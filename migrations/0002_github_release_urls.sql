-- GitHub Releases replaces R2 for build-file hosting.
ALTER TABLE builds ADD COLUMN download_url TEXT;
