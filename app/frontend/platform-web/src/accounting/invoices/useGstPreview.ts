import { useEffect, useState } from 'react';
import { computeGst } from '../tax/taxApi';
import { GstComputation, GstLineInput, GstTreatment } from '../tax/taxTypes';

export interface GstPreviewInput {
  entityId: string;
  gstRegistrationId: string;
  date: string;
  treatment: GstTreatment;
  placeOfSupply: string;
  counterpartyGstin?: string | null;
  reverseCharge?: boolean;
  lines: GstLineInput[];
  /** False until a customer is chosen. */
  ready: boolean;
  /** Sales by default; purchases take input credit and reverse charge. */
  direction?: 'sale' | 'purchase';
}

/**
 * Live GST for a sales or purchase form: asks `POST /books/gst/compute` a moment after typing stops.
 * The service recomputes on save, so this is a preview only.
 */
export function useGstPreview(input: GstPreviewInput): GstComputation | null {
  const [gst, setGst] = useState<GstComputation | null>(null);
  const key = JSON.stringify(input);
  useEffect(() => {
    const ready =
      input.ready &&
      input.lines.length > 0 &&
      input.lines.every((l) => l.taxCode && l.taxableValuePaise !== undefined);
    if (!ready) {
      setGst(null);
      return;
    }
    let active = true;
    const timer = setTimeout(() => {
      computeGst({
        entityId: input.entityId,
        gstRegistrationId: input.gstRegistrationId,
        date: input.date,
        direction: input.direction ?? 'sale',
        treatment: input.treatment,
        counterpartyGstin: input.counterpartyGstin ?? undefined,
        placeOfSupply: input.placeOfSupply,
        reverseCharge: input.reverseCharge,
        lines: input.lines,
      })
        .then((result) => active && setGst(result))
        .catch(() => active && setGst(null));
    }, 350);
    return () => {
      active = false;
      clearTimeout(timer);
    };
    // `key` captures every input of the computation.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return gst;
}
