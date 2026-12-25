import { AbstractControl, ValidationErrors, ValidatorFn } from '@angular/forms';

export const MIN_NEW_PASSWORD_LENGTH = 8;
export const MAX_PASSWORD_LENGTH = 128;

/** JSON Schema measures Unicode code points, not JavaScript UTF-16 code units.
 * Preserve the exact credential; do not trim, normalize or require character classes.
 */
function passwordLength(minimum: number): ValidatorFn {
  return (control: AbstractControl<string>): ValidationErrors | null => {
    if (!control.value) return { required: true };
    const actualLength = [...control.value].length;
    if (actualLength < minimum) return { minlength: { requiredLength: minimum, actualLength } };
    if (actualLength > MAX_PASSWORD_LENGTH) return { maxlength: { requiredLength: MAX_PASSWORD_LENGTH, actualLength } };
    return null;
  };
}

export const newPasswordValidator = passwordLength(MIN_NEW_PASSWORD_LENGTH);
export const existingPasswordValidator = passwordLength(1);
