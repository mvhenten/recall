// A bucket as this service may use it. Blob storage is never listed: what it holds is written down
// in a table, so nothing here can ask for a listing.
export type Bucket = Omit<R2Bucket, "list">;
