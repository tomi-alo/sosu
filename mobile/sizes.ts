// One set of sizes for every screen. __tests__/sizes.test.ts fails when a screen steps off it.
export const RADIUS = { small: 4, medium: 12, large: 16, sheet: 24 }; // album art; fields and picked rows; cards and big buttons; pop-ups
export const CONTROL = { small: 44, quiet: 48, main: 56 };

// anything that floats over the page casts the same shadow
export const FLOATING = { shadowColor: '#000', shadowOpacity: 0.3, shadowRadius: 12, shadowOffset: { width: 0, height: 8 } };

// 3 is only the gap between the playing bars; 9, 30, 40 and 48 are the queue's small print and three titles
export const GAPS = [3, 4, 8, 12, 16, 24, 32, 40];
export const TEXT_SIZES = [9, 13, 14, 15, 16, 17, 20, 24, 30, 32, 40, 48];
