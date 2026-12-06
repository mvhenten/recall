declare namespace Cloudflare {
  interface Env {
    DB: D1Database;
    ARTIFACTS: R2Bucket;
    MAILBOX: DurableObjectNamespace<import("../src/mailbox").Mailbox>;
    TENANT: DurableObjectNamespace<import("../src/tenant").Tenant>;
    TRANSCRIPTS: R2Bucket;
    // The dashboard's build is not bound under test: no test serves the dashboard's page.
    ASSETS: Fetcher;
    TEST_MIGRATIONS: import("cloudflare:test").D1Migration[];
  }
}
