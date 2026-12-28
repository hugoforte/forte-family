// A key for one press of a button, made up here, so that what is sent twice is done
// once. Not crypto.randomUUID, which a page without https does not have.
export const newKey = (): string => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
