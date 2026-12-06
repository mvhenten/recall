export type Refusal = { ok: false; status: 400 | 403 | 404 | 409; error: string };

export const refusal = (status: Refusal["status"], error: string): Refusal => ({ ok: false, status, error });
