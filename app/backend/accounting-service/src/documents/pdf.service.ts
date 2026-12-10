import { Injectable } from '@nestjs/common';
import { dirname, resolve, sep } from 'path';
import pdfmake from 'pdfmake';
import Roboto from 'pdfmake/fonts/Roboto';

const FONTS_DIR = dirname(require.resolve('pdfmake/fonts/Roboto/Roboto-Regular.ttf'));

/**
 * Renders pdfmake document definitions to PDF bytes (B3e). Locked down because documents
 * carry text typed by users: no web addresses, and no files except pdfmake's own fonts.
 */
@Injectable()
export class PdfService {
  private static ready = false;

  constructor() {
    if (!PdfService.ready) {
      pdfmake.setUrlAccessPolicy(() => false);
      pdfmake.setLocalAccessPolicy((path) => resolve(path).startsWith(FONTS_DIR + sep));
      pdfmake.addFonts(Roboto);
      PdfService.ready = true;
    }
  }

  render(definition: Record<string, unknown>): Promise<Buffer> {
    return pdfmake
      .createPdf({ defaultStyle: { font: 'Roboto', fontSize: 9 }, ...definition })
      .getBuffer();
  }
}
