import type { AppDto, EventStatus, EventType, ImpactLevel } from '../contracts/api';
import { RadarRepository } from '../db/repo';
import type { Env } from '../env';
import type { ExtractedPolicy } from './extract';

export type { ImpactLevel } from '../contracts/api';

export interface AppImpactAssessment {
  packageName: string;
  impact: ImpactLevel;
  reason: string;
  actionVi: string;
  dueDate: string | null;
}

export interface ScoreResult {
  severity: number;
  impacts: AppImpactAssessment[];
}

export interface ScoreEventOptions {
  /** Preloaded apps list to avoid repeated D1 queries inside a batch. */
  apps?: AppDto[];
  /** Reference timestamp for deadline urgency calculation (defaults to `new Date()`). */
  now?: Date;
}

const EU_EEA_MARKET_CODES = new Set([
  'EU',
  'EEA',
  'AT',
  'BE',
  'BG',
  'HR',
  'CY',
  'CZ',
  'DK',
  'EE',
  'FI',
  'FR',
  'DE',
  'GR',
  'HU',
  'IS',
  'IE',
  'IT',
  'LV',
  'LI',
  'LT',
  'LU',
  'MT',
  'NL',
  'NO',
  'PL',
  'PT',
  'RO',
  'SK',
  'SI',
  'ES',
  'SE',
]);

const BASE_SEVERITY_BY_TYPE: Record<EventType, number> = {
  mass_removal: 45,
  deadline: 38,
  enforcement_wave: 35,
  policy_new: 30,
  policy_update: 26,
  api_change: 24,
  other: 15,
};

function normalizePermissionName(raw: string): string {
  return raw
    .trim()
    .replace(/^android\.permission\./i, '')
    .toUpperCase();
}

function normalizeSlug(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[_\s]+/g, '-');
}

function isPlatformCompatible(
  eventPlatform: ExtractedPolicy['platform'],
  appPlatforms: AppDto['profile']['platforms'],
): boolean {
  if (eventPlatform === 'both') {
    return true;
  }
  const effectivePlatforms = appPlatforms.length > 0 ? appPlatforms : ['android'];
  return effectivePlatforms.includes('both') || effectivePlatforms.includes(eventPlatform);
}

function isRegionCompatible(eventRegions: string[], appMarkets: string[]): boolean {
  if (eventRegions.length === 0 || appMarkets.length === 0) {
    return true;
  }
  const normalizedRegions = eventRegions.map((region) => region.trim().toUpperCase());
  const normalizedMarkets = appMarkets.map((market) => market.trim().toUpperCase());

  if (normalizedRegions.includes('GLOBAL') || normalizedMarkets.includes('GLOBAL')) {
    return true;
  }

  for (const region of normalizedRegions) {
    if (normalizedMarkets.includes(region)) {
      return true;
    }
    if (
      (region === 'EU' || region === 'EEA') &&
      normalizedMarkets.some((market) => EU_EEA_MARKET_CODES.has(market))
    ) {
      return true;
    }
  }

  return false;
}

function formatPlatformLabelVi(platform: ExtractedPolicy['platform']): string {
  if (platform === 'android') {
    return 'Google Play (Android)';
  }
  if (platform === 'ios') {
    return 'App Store (iOS)';
  }
  return 'Google Play & App Store';
}

/**
 * Evaluates how a single extracted policy impacts a single app profile.
 * Returns `null` when the app is unaffected (`impact = 'none'`).
 */
export function assessAppImpact(
  extracted: ExtractedPolicy,
  app: AppDto,
  hasOfficial: boolean,
): AppImpactAssessment | null {
  if (!isPlatformCompatible(extracted.platform, app.profile.platforms)) {
    return null;
  }

  if (!isRegionCompatible(extracted.regions, app.profile.markets)) {
    return null;
  }

  const dueDate = hasOfficial ? extracted.effective_date : null;
  const reasons: string[] = [];
  const actions: string[] = [];
  let level: ImpactLevel = 'none';

  const upgradeImpact = (candidate: ImpactLevel): void => {
    if (candidate === 'direct' || (candidate === 'possible' && level === 'none')) {
      level = candidate;
    }
  };

  // 1. Android targetSdk / target_api requirement
  const requiredApi = extracted.affects.target_api;
  if (
    requiredApi !== null &&
    (app.profile.platforms.includes('android') || app.profile.platforms.includes('both')) &&
    app.profile.target_sdk !== undefined &&
    app.profile.target_sdk < requiredApi
  ) {
    upgradeImpact('direct');
    reasons.push(`target_sdk hiện tại là ${app.profile.target_sdk} (< ${requiredApi})`);
    actions.push(
      `Nâng targetSdk lên ${requiredApi} và kiểm tra tương thích hành vi hệ thống trên Android mới`,
    );
  }

  // 2. Permissions match
  if (extracted.affects.permissions.length > 0 && app.profile.permissions.length > 0) {
    const appPermMap = new Map<string, string>();
    for (const perm of app.profile.permissions) {
      appPermMap.set(normalizePermissionName(perm), perm);
    }

    const matchedPerms: string[] = [];
    for (const affectedPerm of extracted.affects.permissions) {
      const matched = appPermMap.get(normalizePermissionName(affectedPerm));
      if (matched) {
        matchedPerms.push(matched);
      }
    }

    if (matchedPerms.length > 0) {
      upgradeImpact('direct');
      reasons.push(`App khai báo quyền ${matchedPerms.join(', ')}`);
      actions.push(
        `Rà soát khai báo và luồng sử dụng quyền ${matchedPerms.join(', ')} theo yêu cầu chính sách mới`,
      );
    }
  }

  // 3. SDKs match
  if (extracted.affects.sdks.length > 0 && app.profile.sdks.length > 0) {
    const appSdkMap = new Map<string, string>();
    for (const sdk of app.profile.sdks) {
      appSdkMap.set(normalizeSlug(sdk), sdk);
    }

    const matchedSdks: string[] = [];
    for (const affectedSdk of extracted.affects.sdks) {
      const matched = appSdkMap.get(normalizeSlug(affectedSdk));
      if (matched) {
        matchedSdks.push(matched);
      }
    }

    if (matchedSdks.length > 0) {
      const sdkImpact: ImpactLevel =
        extracted.type === 'deadline' || extracted.type === 'mass_removal' ? 'direct' : 'possible';
      upgradeImpact(sdkImpact);
      reasons.push(`App đang tích hợp SDK ${matchedSdks.join(', ')}`);
      actions.push(`Kiểm tra phiên bản và cấu hình tuân thủ cho SDK ${matchedSdks.join(', ')}`);
    }
  }

  // 4. App category match
  if (extracted.affects.app_categories.length > 0 && app.profile.category) {
    const appCat = app.profile.category.trim().toUpperCase();
    const matchedCat = extracted.affects.app_categories.some(
      (cat) => cat.trim().toUpperCase() === appCat,
    );
    if (matchedCat) {
      upgradeImpact('possible');
      reasons.push(`App thuộc danh mục ${app.profile.category}`);
      if (actions.length === 0) {
        actions.push(
          `Kiểm tra mức độ ảnh hưởng với nhóm ứng dụng danh mục ${app.profile.category}`,
        );
      }
    }
  }

  // 5. General platform-wide policy with no narrow technical filter
  const hasSpecificTechnicalScope =
    extracted.affects.target_api !== null ||
    extracted.affects.permissions.length > 0 ||
    extracted.affects.sdks.length > 0 ||
    extracted.affects.app_categories.length > 0;

  if (!hasSpecificTechnicalScope && extracted.type !== 'other') {
    upgradeImpact('possible');
    reasons.push(`Chính sách áp dụng chung trên ${formatPlatformLabelVi(extracted.platform)}`);
    actions.push(`Rà soát xem ${app.name} có thuộc phạm vi áp dụng của cập nhật này không`);
  }

  if (level === 'none') {
    return null;
  }

  return {
    packageName: app.packageName,
    impact: level,
    reason: reasons.join('; '),
    actionVi: actions.join('; '),
    dueDate,
  };
}

function computeDeadlineUrgencyBonus(effectiveDate: string | null, now: Date): number {
  if (!effectiveDate) {
    return 0;
  }
  const targetMs = Date.parse(`${effectiveDate}T00:00:00.000Z`);
  if (!Number.isFinite(targetMs)) {
    return 0;
  }
  const daysLeft = Math.ceil((targetMs - now.getTime()) / (24 * 60 * 60 * 1_000));
  if (daysLeft <= 14) {
    return 18;
  }
  if (daysLeft <= 30) {
    return 14;
  }
  if (daysLeft <= 90) {
    return 10;
  }
  if (daysLeft <= 180) {
    return 6;
  }
  return 3;
}

export interface ComputeSeverityInput {
  extracted: ExtractedPolicy;
  hasOfficial: boolean;
  corroboration: number;
  impacts: AppImpactAssessment[];
  now?: Date;
}

/**
 * Computes deterministic event severity in [0, 100] from policy type, official confirmation,
 * corroboration count, portfolio app impacts, deadline urgency, and extraction confidence.
 */
export function computeSeverity(input: ComputeSeverityInput): number {
  const { extracted, hasOfficial, corroboration, impacts, now = new Date() } = input;
  let score = BASE_SEVERITY_BY_TYPE[extracted.type];

  if (hasOfficial) {
    score += 20;
  }

  if (corroboration > 1) {
    score += Math.min((corroboration - 1) * 6, 18);
  }

  const directCount = impacts.filter((item) => item.impact === 'direct').length;
  const possibleCount = impacts.filter((item) => item.impact === 'possible').length;
  if (directCount > 0) {
    score += 20;
    if (directCount >= 2) {
      score += 4;
    }
  } else if (possibleCount > 0) {
    score += 10;
  }

  if (hasOfficial && extracted.effective_date) {
    score += computeDeadlineUrgencyBonus(extracted.effective_date, now);
  }

  if (extracted.confidence < 0.5) {
    score -= 15;
  }

  return Math.max(0, Math.min(100, Math.round(score)));
}

export interface DeriveInitialStatusInput {
  hasOfficial: boolean;
  severity: number;
  confidence: number;
  directImpactCount: number;
  corroboration: number;
}

/**
 * Derives the initial workflow status for a newly extracted event.
 * Never escalates low-confidence extractions (e.g. failed `evidence_quote` check) to `action_needed`.
 */
export function deriveInitialEventStatus(input: DeriveInitialStatusInput): EventStatus {
  if (
    input.hasOfficial &&
    input.confidence >= 0.6 &&
    (input.directImpactCount > 0 || input.severity >= 80)
  ) {
    return 'action_needed';
  }
  if (input.hasOfficial && input.confidence >= 0.5) {
    return 'confirmed';
  }
  if (input.corroboration >= 2 || input.severity >= 50) {
    return 'monitoring';
  }
  return 'new';
}

/**
 * Cross-checks an extracted policy against all app profiles in D1 `apps` table
 * and computes both per-app impacts (`direct` / `possible`) and overall severity (0..100).
 */
export async function scoreEvent(
  extracted: ExtractedPolicy,
  hasOfficial: boolean,
  corroboration: number,
  env: Env,
  options: ScoreEventOptions = {},
): Promise<ScoreResult> {
  const apps = options.apps ?? (await new RadarRepository(env.DB).listApps());
  const impacts: AppImpactAssessment[] = [];

  for (const app of apps) {
    const assessment = assessAppImpact(extracted, app, hasOfficial);
    if (assessment) {
      impacts.push(assessment);
    }
  }

  impacts.sort((a, b) => {
    const rank = (impact: ImpactLevel): number =>
      impact === 'direct' ? 0 : impact === 'possible' ? 1 : 2;
    const rankDiff = rank(a.impact) - rank(b.impact);
    if (rankDiff !== 0) {
      return rankDiff;
    }
    return a.packageName.localeCompare(b.packageName);
  });

  const severity = computeSeverity({
    extracted,
    hasOfficial,
    corroboration,
    impacts,
    now: options.now,
  });

  return { severity, impacts };
}
