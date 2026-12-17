/**
 * A small, strict-enough XML reader for TallyPrime exports (no dependency): elements,
 * attributes, text, the five named entities and numeric character references, CDATA,
 * comments, processing instructions and a DOCTYPE are understood. Tally writes plain,
 * well-formed XML, so nothing more is needed; anything unreadable is a clear error.
 */
export interface XmlNode {
  name: string;
  attrs: Record<string, string>;
  children: XmlNode[];
  text: string;
}

export class XmlError extends Error {}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (whole, body: string) => {
    if (body[0] === '#') {
      const code =
        body[1] === 'x' || body[1] === 'X'
          ? parseInt(body.slice(2), 16)
          : parseInt(body.slice(1), 10);
      // Tally writes &#4; and similar control characters; drop what XML text cannot hold.
      if (!Number.isFinite(code) || code < 9 || (code > 13 && code < 32)) return '';
      try {
        return String.fromCodePoint(code);
      } catch {
        return '';
      }
    }
    return ENTITIES[body] ?? whole;
  });
}

export function encodeText(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

const NAME = /[A-Za-z_:][-A-Za-z0-9_:.]*/y;

export function parseXml(input: string): XmlNode {
  const s = input.replace(/^\uFEFF/, '');
  const root: XmlNode = { name: '#document', attrs: {}, children: [], text: '' };
  const stack: XmlNode[] = [root];
  let i = 0;
  const fail = (message: string): never => {
    const line = s.slice(0, i).split('\n').length;
    throw new XmlError(`${message} (line ${line})`);
  };
  while (i < s.length) {
    const lt = s.indexOf('<', i);
    if (lt < 0) {
      appendText(stack[stack.length - 1], s.slice(i));
      break;
    }
    if (lt > i) appendText(stack[stack.length - 1], s.slice(i, lt));
    i = lt;
    if (s.startsWith('<!--', i)) {
      const end = s.indexOf('-->', i + 4);
      if (end < 0) fail('Comment not closed');
      i = end + 3;
    } else if (s.startsWith('<![CDATA[', i)) {
      const end = s.indexOf(']]>', i + 9);
      if (end < 0) fail('CDATA not closed');
      stack[stack.length - 1].text += s.slice(i + 9, end);
      i = end + 3;
    } else if (s.startsWith('<?', i)) {
      const end = s.indexOf('?>', i + 2);
      if (end < 0) fail('Processing instruction not closed');
      i = end + 2;
    } else if (s.startsWith('<!', i)) {
      const end = s.indexOf('>', i + 2);
      if (end < 0) fail('Declaration not closed');
      i = end + 1;
    } else if (s[i + 1] === '/') {
      NAME.lastIndex = i + 2;
      const m = NAME.exec(s);
      if (!m) fail('Bad closing tag');
      const name = m![0];
      const open = stack.pop();
      if (!open || open === root || open.name !== name)
        fail(`Closing </${name}> does not match <${open?.name}>`);
      const end = s.indexOf('>', NAME.lastIndex);
      if (end < 0) fail('Closing tag not closed');
      i = end + 1;
    } else {
      NAME.lastIndex = i + 1;
      const m = NAME.exec(s);
      if (!m) fail('Bad tag');
      const node: XmlNode = { name: m![0], attrs: {}, children: [], text: '' };
      i = NAME.lastIndex;
      for (;;) {
        while (/\s/.test(s[i] ?? '')) i += 1;
        if (s[i] === '>' || s.startsWith('/>', i)) break;
        if (i >= s.length) fail(`<${node.name}> not closed`);
        NAME.lastIndex = i;
        const a = NAME.exec(s);
        if (!a) fail(`Bad attribute in <${node.name}>`);
        i = NAME.lastIndex;
        while (/\s/.test(s[i] ?? '')) i += 1;
        if (s[i] !== '=') fail(`Attribute ${a![0]} has no value`);
        i += 1;
        while (/\s/.test(s[i] ?? '')) i += 1;
        const quote = s[i];
        if (quote !== '"' && quote !== "'") fail(`Attribute ${a![0]} value is not quoted`);
        const end = s.indexOf(quote, i + 1);
        if (end < 0) fail(`Attribute ${a![0]} value not closed`);
        node.attrs[a![0]] = decodeEntities(s.slice(i + 1, end));
        i = end + 1;
      }
      stack[stack.length - 1].children.push(node);
      if (s.startsWith('/>', i)) i += 2;
      else {
        i += 1;
        stack.push(node);
      }
    }
  }
  if (stack.length > 1) throw new XmlError(`<${stack[stack.length - 1].name}> is not closed`);
  return root;
}

function appendText(node: XmlNode, raw: string): void {
  if (node.name === '#document') return;
  node.text += decodeEntities(raw);
}

/** Children (any depth) with a tag name, e.g. every LEDGER in the file. */
export function findAll(node: XmlNode, name: string, out: XmlNode[] = []): XmlNode[] {
  for (const child of node.children) {
    if (child.name === name) out.push(child);
    else findAll(child, name, out);
  }
  return out;
}

/** Text of the first direct child with that name, trimmed ('' when absent). */
export function childText(node: XmlNode, name: string): string {
  return node.children.find((c) => c.name === name)?.text.trim() ?? '';
}

export function children(node: XmlNode, name: string): XmlNode[] {
  return node.children.filter((c) => c.name === name);
}

/** Tally exports are often UTF-16 with a byte-order mark; accept base64 of either. */
export function decodeUpload(base64: string): string {
  const bytes = Buffer.from(base64, 'base64');
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return bytes.subarray(2).toString('utf16le');
  if (bytes[0] === 0xfe && bytes[1] === 0xff) {
    const swapped = Buffer.from(bytes.subarray(2));
    swapped.swap16();
    return swapped.toString('utf16le');
  }
  // UTF-16 without a BOM: every other byte of ASCII text is zero.
  if (bytes.length > 4 && bytes[1] === 0 && bytes[3] === 0) return bytes.toString('utf16le');
  return bytes.toString('utf8').replace(/^\uFEFF/, '');
}
