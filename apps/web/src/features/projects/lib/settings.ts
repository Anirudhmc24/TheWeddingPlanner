import { brandConfigToJson, type BrandConfig } from '@/lib/brand';
import type { ProjectSettingsPatch } from '../queries';

export interface SettingsForm {
  startsOn: string;
  endsOn: string;
  upiId: string;
  upiPayeeName: string;
  brand: BrandConfig;
}

export type SettingsErrors = Partial<Record<'dates' | 'upiId' | 'upiPayeeName', string>>;

// A UPI virtual payment address: handle@psp (e.g. name@okaxis).
const UPI_ID_RE = /^[A-Za-z0-9._-]{2,255}@[A-Za-z][A-Za-z0-9]{1,63}$/;

export function isValidUpiId(value: string): boolean {
  return UPI_ID_RE.test(value);
}

export function validateSettings(form: SettingsForm): SettingsErrors {
  const errors: SettingsErrors = {};
  if (form.startsOn && form.endsOn && form.endsOn < form.startsOn) {
    errors.dates = 'The end date can’t be before the start date.';
  }
  const upi = form.upiId.trim();
  if (upi && !isValidUpiId(upi)) errors.upiId = 'Use the form name@bank, for example priya@okaxis.';
  if (upi && !form.upiPayeeName.trim()) errors.upiPayeeName = 'Add the name guests should see when they pay.';
  return errors;
}

/** Empty strings become null so cleared fields are cleared in the database. */
export function toSettingsPatch(form: SettingsForm): ProjectSettingsPatch {
  return {
    starts_on: form.startsOn || null,
    ends_on: form.endsOn || null,
    upi_id: form.upiId.trim() || null,
    upi_payee_name: form.upiPayeeName.trim() || null,
    brand_config: brandConfigToJson(form.brand),
  };
}
