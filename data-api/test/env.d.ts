declare module "*.sql?raw" {
  const s: string;
  export default s;
}
declare namespace Cloudflare {
  interface Env {
    DB: D1Database;
    MIRROR: R2Bucket;
    ALLOWED_ORIGINS: string;
  }
}
