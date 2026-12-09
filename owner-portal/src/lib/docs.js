/* A society's papers: what the portal accepts, and how it names their size. */

export const DOC_KINDS = ['Agreement', 'Registration', 'KYC', 'Bank proof', 'Other'];
export const ACCEPT = 'application/pdf,image/jpeg,image/png,image/webp,image/heic';
const MAX = 8 * 1024 * 1024;
export const size = n => (n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB');
/** the reason a file can't be taken, or '' */
export const fileProblem = f => (!f ? 'Choose a file.' : f.size > MAX ? 'That file is over 8 MB. Scan it at a lower resolution or split it.' : !/\.(pdf|jpe?g|png|webp|heic)$/i.test(f.name) ? 'Only PDFs and photos (JPEG, PNG, WebP, HEIC) can be uploaded.' : '');
