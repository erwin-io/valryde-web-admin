import { FormControl } from '@angular/forms';
import { existingPasswordValidator, newPasswordValidator } from './password.validators';

describe('Password length matches API Unicode code points', () => {
  const emoji = '😀';

  it.each([['1234567', false], ['12345678', true], [emoji.repeat(7), false], [emoji.repeat(8), true],
    [emoji.repeat(128), true], [emoji.repeat(129), false], ['        ', true], ['e\u0301'.repeat(4), true]])(
    'applies only length for a new password %j', (value, valid) => {
      const control = new FormControl(value, { nonNullable: true, validators: newPasswordValidator });
      expect(control.valid).toBe(valid);
      expect(control.value).toBe(value);
    }
  );

  it.each([['', false], ['7', true], [emoji.repeat(128), true], [emoji.repeat(129), false]])(
    'accepts existing credentials of 1–128 code points %j', (value, valid) => {
      const control = new FormControl(value, { nonNullable: true, validators: existingPasswordValidator });
      expect(control.valid).toBe(valid);
      expect(control.value).toBe(value);
    }
  );
});
