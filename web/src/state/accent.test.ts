import { describe, expect, it } from 'vitest';
import { themeBgHex } from './accent';

describe('theme-color de la barra de título', () => {
  it('coincide con --bg-raw: grafito cálido en oscuro y neutro en claro', () => {
    expect(themeBgHex(true)).toBe('#1c1a19');
    expect(themeBgHex(false)).toBe('#f3f3f3');
  });
});
