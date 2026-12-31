// accents and apostrophes are not worth missing a song over
export const plain = (text: string) => text.normalize('NFD').replace(/[\u0300-\u036f'’]/g, '').toLowerCase();
