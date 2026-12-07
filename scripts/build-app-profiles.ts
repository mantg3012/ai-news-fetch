/**
 * Local CLI script to scan Android app repositories (`AndroidManifest.xml` and `build.gradle(.kts)`)
 * and generate `config/apps.yaml` (Phase 1).
 *
 * TODO(IMPLEMENTATION_BRIEF.md Section 3, Section 4 & Section 8 - Phase 1: Hồ sơ app):
 * - Read package_name, target_sdk, permissions, ui_stack, and SDK dependencies from local repos.
 * - Emit validated `config/apps.yaml`.
 */
export async function buildAppProfiles(_repoDirs: string[]): Promise<void> {
  throw new Error('Not implemented');
}
