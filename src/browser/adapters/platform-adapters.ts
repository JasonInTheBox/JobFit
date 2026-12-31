import type { JobSnapshot } from '../../domain/job/schemas';
import { collectVisibleText, normalizeWhitespace } from '../dom/extract-page-text';

export interface PlatformJobAdapterResult {
  platform: JobSnapshot['platform'];
  title?: string;
  company?: string;
  location?: string;
  /** Optional metadata pills (salary, remote/hybrid, full-time) rendered outside description body. */
  metadataHintsText?: string;
  description: string;
}

export interface PlatformJobAdapter {
  platform: JobSnapshot['platform'];
  matches: (url: URL) => boolean;
  extract: (doc: Document, url: URL) => PlatformJobAdapterResult | null;
}

function extractCleanElementText(el: Element | null): string {
  if (!el) return '';
  return collectVisibleText(el);
}

function extractCombinedSelectorText(doc: Document, selector: string): string | undefined {
  const parts = Array.from(doc.querySelectorAll(selector))
    .map((el) => extractCleanElementText(el))
    .filter(Boolean);
  const joined = normalizeWhitespace(parts.join(' · '));
  return joined || undefined;
}

function extractOgSiteName(doc: Document): string | undefined {
  const og = doc.querySelector('meta[property="og:site_name"]')?.getAttribute('content') ?? '';
  const cleaned = normalizeWhitespace(og);
  return cleaned || undefined;
}

function humanizeSlug(slug: string): string | undefined {
  if (!slug || /^[0-9a-f-]{20,}$/i.test(slug)) return undefined;
  const cleaned = slug
    .replace(/[-_]+/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase())
    .trim();
  return cleaned || undefined;
}

const GreenhouseAdapter: PlatformJobAdapter = {
  platform: 'greenhouse',
  matches: (url) => /(?:^|\.)greenhouse\.io$/i.test(url.hostname),
  extract: (doc, url) => {
    const title =
      extractCleanElementText(
        doc.querySelector('h1.app-title, .job__title h1, .section-header h1, h1'),
      ) || undefined;
    const rawCompany = extractCleanElementText(doc.querySelector('.company-name')).replace(
      /^at\s+/i,
      '',
    );
    const pathOrg = url.pathname.split('/').filter(Boolean)[0] ?? '';
    const company =
      normalizeWhitespace(rawCompany) ||
      extractOgSiteName(doc) ||
      (pathOrg && pathOrg !== 'jobs' ? humanizeSlug(pathOrg) : undefined);
    const location =
      extractCleanElementText(doc.querySelector('.location, .job__location')) || undefined;
    const metadataHintsText = extractCombinedSelectorText(
      doc,
      '.pay-range, .job__pay-range, [class*="compensation"], .job__location',
    );
    // Prefer dedicated job-description containers before broader #content wrapper.
    const descEl =
      doc.querySelector('.job__description, .job-post-content, [class*="job__description"]') ??
      doc.querySelector('#content');
    const description = extractCleanElementText(descEl);
    if (description.length < 40) return null;

    return {
      platform: 'greenhouse',
      title,
      company,
      location,
      metadataHintsText,
      description,
    };
  },
};

const LeverAdapter: PlatformJobAdapter = {
  platform: 'lever',
  matches: (url) => /(?:^|\.)lever\.co$/i.test(url.hostname),
  extract: (doc, url) => {
    const title =
      extractCleanElementText(doc.querySelector('.posting-headline h2, h1')) || undefined;
    const location =
      extractCleanElementText(doc.querySelector('.posting-categories .location')) || undefined;
    const metadataHintsText = extractCombinedSelectorText(
      doc,
      '.posting-categories .commitment, .posting-categories .workplaceTypes, .posting-categories .department',
    );
    const sections = Array.from(
      doc.querySelectorAll('.section-wrapper .section, [data-qa="job-description"]'),
    );
    const description = sections
      .map((s) => extractCleanElementText(s))
      .filter(Boolean)
      .join('\n\n');
    if (description.length < 40) return null;

    const logoAlt = doc.querySelector('.main-header-logo img')?.getAttribute('alt') ?? '';
    const pathOrg = url.pathname.split('/').filter(Boolean)[0] ?? '';
    const company =
      normalizeWhitespace(logoAlt.replace(/\s+logo$/i, '')) || humanizeSlug(pathOrg) || undefined;

    return {
      platform: 'lever',
      title,
      company,
      location,
      metadataHintsText,
      description,
    };
  },
};

const AshbyAdapter: PlatformJobAdapter = {
  platform: 'ashby',
  matches: (url) => /(?:^|\.)ashbyhq\.com$/i.test(url.hostname),
  extract: (doc, url) => {
    const title =
      extractCleanElementText(
        doc.querySelector('h1.ashby-job-posting-heading, [data-testid="job-posting-title"], h1'),
      ) || undefined;
    const location =
      extractCleanElementText(
        doc.querySelector(
          '[data-testid="job-posting-location"], .ashby-job-posting-brief-location',
        ),
      ) || undefined;
    const metadataHintsText = extractCombinedSelectorText(
      doc,
      '[class*="ashby-job-posting-left-pane"] [class*="section"], [data-testid="job-posting-compensation"], [data-testid="job-posting-employment-type"]',
    );

    const pathOrg = url.pathname.split('/').filter(Boolean)[0] ?? '';
    const company = extractOgSiteName(doc) || humanizeSlug(pathOrg);

    const descEl =
      doc.querySelector(
        '[data-testid="job-posting-description"], .ashby-job-posting-brief-description, [class*="job-posting-description"]',
      ) ?? doc.querySelector('main, [role="main"]');
    const description = extractCleanElementText(descEl);
    if (description.length < 40) return null;

    return {
      platform: 'ashby',
      title,
      company,
      location,
      metadataHintsText,
      description,
    };
  },
};

const WorkdayAdapter: PlatformJobAdapter = {
  platform: 'workday',
  matches: (url) =>
    /(?:^|\.)myworkdayjobs\.com$/i.test(url.hostname) ||
    /(?:^|\.)myworkdaysite\.com$/i.test(url.hostname),
  extract: (doc, url) => {
    const title =
      extractCleanElementText(
        doc.querySelector(
          '[data-automation-id="jobPostingHeader"], h2[data-automation-id*="title"], h1',
        ),
      ) || undefined;
    const location =
      extractCleanElementText(
        doc.querySelector('[data-automation-id="locations"] dd, [data-automation-id="locations"]'),
      ) || undefined;
    const metadataHintsText = extractCombinedSelectorText(
      doc,
      '[data-automation-id="time"], [data-automation-id="remoteType"], [data-automation-id="locations"]',
    );

    const sub = url.hostname.split('.')[0] ?? '';
    const company =
      extractOgSiteName(doc) || (sub && sub !== 'www' ? humanizeSlug(sub) : undefined);

    const descEl =
      doc.querySelector('[data-automation-id="jobPostingDescription"]') ??
      doc.querySelector('[data-automation-id="jobPostingPage"], main, [role="main"]');
    const description = extractCleanElementText(descEl);
    if (description.length < 40) return null;

    return {
      platform: 'workday',
      title,
      company,
      location,
      metadataHintsText,
      description,
    };
  },
};

// Strictly read-only extraction of visible DOM on user-opened tabs (never bypasses auth/anti-bot).
const LinkedInAdapter: PlatformJobAdapter = {
  platform: 'linkedin',
  matches: (url) => /(?:^|\.)linkedin\.com$/i.test(url.hostname),
  extract: (doc) => {
    const title =
      extractCleanElementText(
        doc.querySelector(
          '.job-details-jobs-unified-top-card__job-title, .top-card-layout__title, h1',
        ),
      ) || undefined;
    const company =
      extractCleanElementText(
        doc.querySelector(
          '.job-details-jobs-unified-top-card__company-name, .topcard__org-name-link',
        ),
      ) || undefined;
    const location =
      extractCleanElementText(
        doc.querySelector('.job-details-jobs-unified-top-card__bullet, .topcard__flavor--bullet'),
      ) || undefined;
    const metadataHintsText = extractCombinedSelectorText(
      doc,
      '.job-details-preferences-and-skills, .job-details-jobs-unified-top-card__job-insight, .salary-main-rail-card',
    );
    const descEl = doc.querySelector(
      '.jobs-description__content, .jobs-box__html-content, .show-more-less-html__markup, #job-details',
    );
    const description = extractCleanElementText(descEl);
    if (description.length < 40) return null;

    return {
      platform: 'linkedin',
      title,
      company,
      location,
      metadataHintsText,
      description,
    };
  },
};

const IndeedAdapter: PlatformJobAdapter = {
  platform: 'indeed',
  matches: (url) => /(?:^|\.)indeed\.com$/i.test(url.hostname),
  extract: (doc) => {
    const title =
      extractCleanElementText(
        doc.querySelector(
          '[data-testid="jobsearch-JobInfoHeader-title"], .jobsearch-JobInfoHeader-title, h1',
        ),
      ) || undefined;
    const company =
      extractCleanElementText(
        doc.querySelector(
          '[data-testid="inlineHeader-companyName"], [data-testid="jobsearch-JobInfoHeader-companyNameSimple"], .jobsearch-InlineCompanyRating-companyHeader',
        ),
      ) || undefined;
    const location =
      extractCleanElementText(
        doc.querySelector(
          '[data-testid="inlineHeader-companyLocation"], [data-testid="job-location"]',
        ),
      ) || undefined;
    const metadataHintsText = extractCombinedSelectorText(
      doc,
      '#salaryInfoAndJobType, [data-testid="attribute_snippet_testid"], .js-match-insights-provider-tvvxwd',
    );
    const descEl = doc.querySelector('#jobDescriptionText, .jobsearch-jobDescriptionText');
    const description = extractCleanElementText(descEl);
    if (description.length < 40) return null;

    return {
      platform: 'indeed',
      title,
      company,
      location,
      metadataHintsText,
      description,
    };
  },
};

const SmartRecruitersAdapter: PlatformJobAdapter = {
  platform: 'smartrecruiters',
  matches: (url) => /(?:^|\.)smartrecruiters\.com$/i.test(url.hostname),
  extract: (doc, url) => {
    const title =
      extractCleanElementText(doc.querySelector('h1.job-title, [itemprop="title"], h1')) ||
      undefined;
    const pathOrg = url.pathname.split('/').filter(Boolean)[0] ?? '';
    const company =
      extractCleanElementText(
        doc.querySelector('[itemprop="hiringOrganization"], .header-logo img'),
      ) ||
      doc.querySelector('.header-logo img')?.getAttribute('alt')?.trim() ||
      humanizeSlug(pathOrg);
    const location =
      extractCleanElementText(
        doc.querySelector('spl-job-location, [itemprop="jobLocation"], .job-detail .location'),
      ) || undefined;
    const metadataHintsText = extractCombinedSelectorText(
      doc,
      '[itemprop="employmentType"], .job-detail li',
    );
    const descEl =
      doc.querySelector('.job-sections, [itemprop="description"], #st-jobDescription') ??
      doc.querySelector('main, [role="main"]');
    const description = extractCleanElementText(descEl);
    if (description.length < 40) return null;

    return {
      platform: 'smartrecruiters',
      title,
      company,
      location,
      metadataHintsText,
      description,
    };
  },
};

const WorkableAdapter: PlatformJobAdapter = {
  platform: 'workable',
  matches: (url) => /(?:^|\.)workable\.com$/i.test(url.hostname),
  extract: (doc, url) => {
    const title =
      extractCleanElementText(doc.querySelector('[data-ui="job-title"], h1')) || undefined;
    const pathOrg = url.pathname.split('/').filter(Boolean)[0] ?? '';
    const company =
      extractCleanElementText(doc.querySelector('[data-ui="company-name"]')) ||
      extractOgSiteName(doc) ||
      humanizeSlug(pathOrg);
    const location =
      extractCleanElementText(doc.querySelector('[data-ui="job-location"]')) || undefined;
    const metadataHintsText = extractCombinedSelectorText(
      doc,
      '[data-ui="job-workplace"], [data-ui="job-type"], [data-ui="job-salary"]',
    );
    const sections = Array.from(
      doc.querySelectorAll(
        '[data-ui="job-description"], [data-ui="job-requirements"], [data-ui="job-benefits"]',
      ),
    );
    const description =
      sections.length > 0
        ? sections
            .map((s) => extractCleanElementText(s))
            .filter(Boolean)
            .join('\n\n')
        : extractCleanElementText(doc.querySelector('main, [role="main"]'));
    if (description.length < 40) return null;

    return {
      platform: 'workable',
      title,
      company,
      location,
      metadataHintsText,
      description,
    };
  },
};

const RipplingAdapter: PlatformJobAdapter = {
  platform: 'rippling',
  matches: (url) => /(?:^|\.)rippling\.com$/i.test(url.hostname),
  extract: (doc, url) => {
    const title =
      extractCleanElementText(doc.querySelector('[data-testid="job-title"], h1, h2')) || undefined;
    const pathOrg = url.pathname.split('/').filter(Boolean)[0] ?? '';
    const company =
      extractCleanElementText(doc.querySelector('[data-testid="company-name"]')) ||
      extractOgSiteName(doc) ||
      humanizeSlug(pathOrg);
    const location =
      extractCleanElementText(
        doc.querySelector('[data-testid="job-location"], [class*="location"]'),
      ) || undefined;
    const metadataHintsText = extractCombinedSelectorText(
      doc,
      '[data-testid="job-compensation"], [data-testid="job-metadata"]',
    );
    const descEl =
      doc.querySelector('[data-testid="job-description"], [class*="job-description"]') ??
      doc.querySelector('main, [role="main"]');
    const description = extractCleanElementText(descEl);
    if (description.length < 40) return null;

    return {
      platform: 'rippling',
      title,
      company,
      location,
      metadataHintsText,
      description,
    };
  },
};

const BambooHRAdapter: PlatformJobAdapter = {
  platform: 'bamboohr',
  matches: (url) => /(?:^|\.)bamboohr\.com$/i.test(url.hostname),
  extract: (doc, url) => {
    const title =
      extractCleanElementText(doc.querySelector('.BambooHR-ATS-JobTitle, h2, h1')) || undefined;
    const sub = url.hostname.split('.')[0] ?? '';
    const company =
      extractOgSiteName(doc) || (sub && sub !== 'www' ? humanizeSlug(sub) : undefined);
    const location =
      extractCleanElementText(
        doc.querySelector(
          '.BambooHR-ATS-Location, [class*="JobLocation"], [data-bi-id="location"]',
        ),
      ) || undefined;
    const metadataHintsText = extractCombinedSelectorText(
      doc,
      '.BambooHR-ATS-Department, [class*="EmploymentType"]',
    );
    const descEl =
      doc.querySelector('.BambooHR-ATS-Description, [class*="JobDescription"], .fabric-editor') ??
      doc.querySelector('main, [role="main"]');
    const description = extractCleanElementText(descEl);
    if (description.length < 40) return null;

    return {
      platform: 'bamboohr',
      title,
      company,
      location,
      metadataHintsText,
      description,
    };
  },
};

const ICIMSAdapter: PlatformJobAdapter = {
  platform: 'icims',
  matches: (url) => /(?:^|\.)icims\.com$/i.test(url.hostname),
  extract: (doc, url) => {
    const title =
      extractCleanElementText(doc.querySelector('h1.iCIMS_Header, .iCIMS_JobTitle, h1')) ||
      undefined;
    const sub = url.hostname.split('.')[0] ?? '';
    const company =
      extractOgSiteName(doc) ||
      (sub && !/^careers?$/i.test(sub) ? humanizeSlug(sub.replace(/^careers?-/i, '')) : undefined);
    const location =
      extractCleanElementText(doc.querySelector('.iCIMS_JobHeaderData, [class*="JobLocation"]')) ||
      undefined;
    const descEl =
      doc.querySelector('.iCIMS_JobContent, .iCIMS_MainWrapper, #iCIMS_MainContent') ??
      doc.querySelector('main, [role="main"]');
    const description = extractCleanElementText(descEl);
    if (description.length < 40) return null;

    return {
      platform: 'icims',
      title,
      company,
      location,
      description,
    };
  },
};

const TaleoAdapter: PlatformJobAdapter = {
  platform: 'taleo',
  matches: (url) => /(?:^|\.)taleo\.net$/i.test(url.hostname),
  extract: (doc, url) => {
    const title =
      extractCleanElementText(
        doc.querySelector(
          '.titlepage, #requisitionDescriptionInterface\\.reqTitleLinkAction\\.row1, h1',
        ),
      ) || undefined;
    const sub = url.hostname.split('.')[0] ?? '';
    const company = extractOgSiteName(doc) || humanizeSlug(sub);
    const location =
      extractCleanElementText(
        doc.querySelector(
          '#requisitionDescriptionInterface\\.ID1687\\.row1, .contentlinepanel .text',
        ),
      ) || undefined;
    const descEl =
      doc.querySelector(
        '#requisitionDescriptionInterface\\.descRequisitionContainer, .editablesection, .mastercontentpanel3',
      ) ?? doc.querySelector('main, [role="main"]');
    const description = extractCleanElementText(descEl);
    if (description.length < 40) return null;

    return {
      platform: 'taleo',
      title,
      company,
      location,
      description,
    };
  },
};

const OracleHCMAdapter: PlatformJobAdapter = {
  platform: 'oracle_hcm',
  matches: (url) =>
    /(?:^|\.)oraclecloud\.com$/i.test(url.hostname) &&
    /candidateexperience|hcmui|requisitions/i.test(url.pathname),
  extract: (doc) => {
    const title =
      extractCleanElementText(
        doc.querySelector('.job-details__title, [data-qa="job-title"], h1'),
      ) || undefined;
    const company = extractOgSiteName(doc);
    const location =
      extractCleanElementText(
        doc.querySelector('.job-details__subtitle, [data-qa="job-location"]'),
      ) || undefined;
    const metadataHintsText = extractCombinedSelectorText(doc, '.job-meta__item');
    const descEl =
      doc.querySelector('.job-details__description-content, .job-details__main') ??
      doc.querySelector('main, [role="main"]');
    const description = extractCleanElementText(descEl);
    if (description.length < 40) return null;

    return {
      platform: 'oracle_hcm',
      title,
      company,
      location,
      metadataHintsText,
      description,
    };
  },
};

const JobviteAdapter: PlatformJobAdapter = {
  platform: 'jobvite',
  matches: (url) => /(?:^|\.)jobvite\.com$/i.test(url.hostname),
  extract: (doc, url) => {
    const title =
      extractCleanElementText(doc.querySelector('h2.jv-header, .jv-job-detail-title, h1')) ||
      undefined;
    const pathOrg = url.pathname.split('/').filter(Boolean)[0] ?? '';
    const company = extractOgSiteName(doc) || humanizeSlug(pathOrg);
    const location = extractCleanElementText(doc.querySelector('.jv-job-detail-meta')) || undefined;
    const descEl =
      doc.querySelector('.jv-job-detail-description') ?? doc.querySelector('main, [role="main"]');
    const description = extractCleanElementText(descEl);
    if (description.length < 40) return null;

    return {
      platform: 'jobvite',
      title,
      company,
      location,
      description,
    };
  },
};

const WellfoundAdapter: PlatformJobAdapter = {
  platform: 'wellfound',
  matches: (url) =>
    /(?:^|\.)wellfound\.com$/i.test(url.hostname) || /(?:^|\.)angel\.co$/i.test(url.hostname),
  extract: (doc) => {
    const title =
      extractCleanElementText(doc.querySelector('[data-test="JobTitle"], h1, h2')) || undefined;
    const company =
      extractCleanElementText(
        doc.querySelector(
          '[data-test="StartupName"], a[href*="/company/"] h2, a[href*="/company/"]',
        ),
      ) || undefined;
    const location =
      extractCleanElementText(doc.querySelector('[data-test="JobLocation"]')) || undefined;
    const metadataHintsText = extractCombinedSelectorText(
      doc,
      '[data-test="JobCompensation"], [data-test="JobType"], [data-test="RemotePolicy"]',
    );
    const descEl =
      doc.querySelector('[data-test="JobDescription"], [id*="job-description"]') ??
      doc.querySelector('main, [role="main"]');
    const description = extractCleanElementText(descEl);
    if (description.length < 40) return null;

    return {
      platform: 'wellfound',
      title,
      company,
      location,
      metadataHintsText,
      description,
    };
  },
};

const HandshakeAdapter: PlatformJobAdapter = {
  platform: 'handshake',
  matches: (url) =>
    /(?:^|\.)joinhandshake\.com$/i.test(url.hostname) ||
    /(?:^|\.)joinhandshake\.co\.uk$/i.test(url.hostname),
  extract: (doc) => {
    const title =
      extractCleanElementText(doc.querySelector('[data-hook="job-title"], h1')) || undefined;
    const company =
      extractCleanElementText(
        doc.querySelector('[data-hook="employer-name"], a[href*="/employers/"]'),
      ) || undefined;
    const location =
      extractCleanElementText(doc.querySelector('[data-hook="job-location"]')) || undefined;
    const metadataHintsText = extractCombinedSelectorText(
      doc,
      '[data-hook="job-salary"], [data-hook="job-type"], [data-hook="work-authorization"]',
    );
    const descEl =
      doc.querySelector('[data-hook="job-description"], [class*="job-description"]') ??
      doc.querySelector('main, [role="main"]');
    const description = extractCleanElementText(descEl);
    if (description.length < 40) return null;

    return {
      platform: 'handshake',
      title,
      company,
      location,
      metadataHintsText,
      description,
    };
  },
};

const GlassdoorAdapter: PlatformJobAdapter = {
  platform: 'glassdoor',
  matches: (url) => /(?:^|\.)glassdoor\.[a-z]{2,3}(?:\.[a-z]{2})?$/i.test(url.hostname),
  extract: (doc) => {
    const title =
      extractCleanElementText(
        doc.querySelector('[data-test="job-title"], [id^="jd-job-title"], h1'),
      ) || undefined;
    const company =
      extractCleanElementText(
        doc.querySelector('[data-test="employerName"], [class*="EmployerProfile_employerName"]'),
      ) || undefined;
    const location =
      extractCleanElementText(doc.querySelector('[data-test="location"]')) || undefined;
    const metadataHintsText = extractCombinedSelectorText(
      doc,
      '[data-test="detailSalary"], [class*="SalaryEstimate"]',
    );
    const descEl =
      doc.querySelector(
        '[class*="JobDetails_jobDescription"], .jobDescriptionContent, #JobDescriptionContainer',
      ) ?? doc.querySelector('main, [role="main"]');
    const description = extractCleanElementText(descEl);
    if (description.length < 40) return null;

    return {
      platform: 'glassdoor',
      title,
      company,
      location,
      metadataHintsText,
      description,
    };
  },
};

const BuiltInAdapter: PlatformJobAdapter = {
  platform: 'builtin',
  matches: (url) => /(?:^|\.)builtin[a-z]*\.com$/i.test(url.hostname),
  extract: (doc) => {
    const title =
      extractCleanElementText(doc.querySelector('h1.job-title, [data-id="job-title"], h1')) ||
      undefined;
    const company =
      extractCleanElementText(doc.querySelector('[data-id="company-title"], .company-title')) ||
      undefined;
    const location =
      extractCleanElementText(doc.querySelector('[data-id="job-location"], .job-location')) ||
      undefined;
    const metadataHintsText = extractCombinedSelectorText(
      doc,
      '[data-id="job-salary"], [data-id="work-type"], .job-info-bar',
    );
    const descEl =
      doc.querySelector('[id^="job-description"], .job-description, [data-id="job-description"]') ??
      doc.querySelector('main, [role="main"]');
    const description = extractCleanElementText(descEl);
    if (description.length < 40) return null;

    return {
      platform: 'builtin',
      title,
      company,
      location,
      metadataHintsText,
      description,
    };
  },
};

export const PLATFORM_JOB_ADAPTERS: readonly PlatformJobAdapter[] = [
  GreenhouseAdapter,
  LeverAdapter,
  AshbyAdapter,
  WorkdayAdapter,
  LinkedInAdapter,
  IndeedAdapter,
  SmartRecruitersAdapter,
  WorkableAdapter,
  RipplingAdapter,
  BambooHRAdapter,
  ICIMSAdapter,
  TaleoAdapter,
  OracleHCMAdapter,
  JobviteAdapter,
  WellfoundAdapter,
  HandshakeAdapter,
  GlassdoorAdapter,
  BuiltInAdapter,
];

export function extractWithPlatformAdapter(
  doc: Document,
  urlString: string,
): PlatformJobAdapterResult | null {
  let parsed: URL;
  try {
    parsed = new URL(urlString);
  } catch {
    return null;
  }

  for (const adapter of PLATFORM_JOB_ADAPTERS) {
    if (adapter.matches(parsed)) {
      const result = adapter.extract(doc, parsed);
      if (result) return result;
    }
  }
  return null;
}
