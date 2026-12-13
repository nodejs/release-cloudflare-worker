export interface Env {
  /**
   * Environment the worker is running in
   */
  ENVIRONMENT: 'dev' | 'staging' | 'prod' | 'e2e-tests';

  LOG_ERRORS?: boolean;

  /**
   * R2 bucket we read from
   */
  R2_BUCKET: R2Bucket;

  /**
   * KV namespace with cached directory listings
   */
  DIRECTORY_CACHE: KVNamespace;

  /**
   * Temp flag for whether or not to use KV instead of S3
   */
  USE_KV: boolean;

  /**
   * Temp list of directory prefixes that KV should be used for listing
   */
  KV_DIRECTORIES?: Array<string>;

  /**
   * Sentry DSN, used for error monitoring
   * If missing, Sentry isn't used
   */
  SENTRY_DSN?: string;
}
