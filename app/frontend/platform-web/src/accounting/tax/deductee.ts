import { parseRupees } from '../../shared/format';
import { kindFromPan, PAN_FORMAT } from './taxLabels';
import { DeducteeInput, DeducteeKind } from './taxTypes';

/** What the deductee form holds while typing (amount as rupees text). */
export interface DeducteeForm {
  deducteeName: string;
  pan: string;
  deducteeKind: DeducteeKind;
  section: string;
  date: string;
  amount: string;
  nonFiler: boolean;
}

export function blankDeductee(date: string): DeducteeForm {
  return {
    deducteeName: '',
    pan: '',
    deducteeKind: 'company',
    section: '194C',
    date,
    amount: '',
    nonFiler: false,
  };
}

/** Form → API input, or the problems to show. */
export function deducteeInput(
  entityId: string,
  form: DeducteeForm,
): { input: DeducteeInput | null; problems: string[] } {
  const problems: string[] = [];
  const pan = form.pan.trim().toUpperCase();
  const amountPaise = parseRupees(form.amount);
  if (!form.deducteeName.trim()) problems.push('Enter who is paid (deductee name)');
  if (pan && !PAN_FORMAT.test(pan)) problems.push('PAN must look like ABCDE1234F');
  if (pan && PAN_FORMAT.test(pan) && kindFromPan(pan) !== form.deducteeKind)
    problems.push('The PAN does not match the deductee type (its 4th letter tells the type)');
  if (amountPaise === null || amountPaise <= 0) problems.push('Enter the amount in rupees');
  if (!form.date) problems.push('Enter the date');
  if (problems.length) return { input: null, problems };
  return {
    input: {
      entityId,
      deducteeName: form.deducteeName.trim(),
      pan: pan || undefined,
      deducteeKind: form.deducteeKind,
      section: form.section,
      date: form.date,
      amountPaise: amountPaise!,
      nonFiler: form.nonFiler || undefined,
    },
    problems,
  };
}
