import { useState } from 'react';
import {
  ArrowLeft,
  Check,
  Copy,
  FileText,
  HeartHandshake,
  Mail,
  MessageSquarePlus,
  Scale,
  Shield,
} from 'lucide-react';

export type LegalPageId = 'privacy' | 'terms' | 'dmca' | 'support';

export const LEGAL_PAGE_PATHS: Record<LegalPageId, string> = {
  privacy: '/privacy-policy',
  terms: '/terms-of-use',
  dmca: '/dmca-compliance',
  support: '/support',
};

export const LEGAL_PAGE_TITLES: Record<LegalPageId, string> = {
  privacy: 'Privacy Policy — DietGuard',
  terms: 'Terms of Use — DietGuard',
  dmca: 'DMCA Compliance — DietGuard',
  support: 'Support DietGuard — DietGuard',
};

const CONTACT_EMAIL = 'aasutoshmehta6294@gmail.com';
const EFFECTIVE_DATE = 'December 11, 2026';

const SHARE_MESSAGE =
  'Check out DietGuard — a free tool built for anyone with religious dietary rules (Jain, Swaminarayan, Lacto-Vegetarian) or medical food allergies. It checks real restaurant menus, highlights dishes you can order as-is or modify, and lets you scan paper menus in seconds: https://dietguard.ai.studio';

export function resolveLegalPageFromPath(pathname: string): LegalPageId | null {
  const normalized = pathname.toLowerCase().replace(/\/+$/, '') || '/';
  if (normalized === '/privacy' || normalized === '/privacy-policy') {
    return 'privacy';
  }
  if (normalized === '/terms' || normalized === '/terms-of-use') {
    return 'terms';
  }
  if (normalized === '/dmca' || normalized === '/dmca-compliance') {
    return 'dmca';
  }
  if (normalized === '/support' || normalized === '/support-dietguard') {
    return 'support';
  }
  return null;
}

interface LegalSupportPagesProps {
  page: LegalPageId;
  onNavigatePage: (page: LegalPageId) => void;
  onBackHome: () => void;
  onOpenFeedback: () => void;
}

const PAGE_TABS: {
  id: LegalPageId;
  label: string;
  href: string;
  icon: typeof Shield;
}[] = [
  { id: 'privacy', label: 'Privacy Policy', href: LEGAL_PAGE_PATHS.privacy, icon: Shield },
  { id: 'terms', label: 'Terms of Use', href: LEGAL_PAGE_PATHS.terms, icon: FileText },
  { id: 'dmca', label: 'DMCA Compliance', href: LEGAL_PAGE_PATHS.dmca, icon: Scale },
  { id: 'support', label: 'Support DietGuard', href: LEGAL_PAGE_PATHS.support, icon: HeartHandshake },
];

export function LegalSupportPages({
  page,
  onNavigatePage,
  onBackHome,
  onOpenFeedback,
}: LegalSupportPagesProps) {
  const [copiedShare, setCopiedShare] = useState(false);

  const handleCopyShare = () => {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(SHARE_MESSAGE).then(() => {
        setCopiedShare(true);
        window.setTimeout(() => setCopiedShare(false), 2500);
      });
    }
  };

  return (
    <div className="max-w-4xl mx-auto w-full space-y-6">
      {/* Back & Cross-Page Navigation */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-[#E4E7E4]">
        <a
          href="/"
          onClick={(e) => {
            e.preventDefault();
            onBackHome();
          }}
          className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#14532D] hover:underline whitespace-nowrap shrink-0 self-start"
        >
          <ArrowLeft className="w-4 h-4" aria-hidden="true" />
          <span>Back to DietGuard Search</span>
        </a>

        <nav
          aria-label="Legal and support pages"
          className="flex flex-wrap items-center gap-1.5"
        >
          {PAGE_TABS.map((tab) => {
            const Icon = tab.icon;
            const isActive = tab.id === page;
            return (
              <a
                key={tab.id}
                href={tab.href}
                onClick={(e) => {
                  e.preventDefault();
                  onNavigatePage(tab.id);
                }}
                aria-current={isActive ? 'page' : undefined}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border whitespace-nowrap shrink-0 transition-colors ${
                  isActive
                    ? 'bg-[#14532D] border-[#14532D] text-white'
                    : 'bg-white border-[#DCE2DD] text-[#3C4A42] hover:border-[#14532D] hover:text-[#14532D]'
                }`}
              >
                <Icon className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{tab.label}</span>
              </a>
            );
          })}
        </nav>
      </div>

      {/* Main Document Canvas */}
      <article className="bg-white border border-[#DCE2DD] rounded-xl p-6 sm:p-10 space-y-8">
        {page === 'privacy' ? (
          <>
            <header className="space-y-2 pb-6 border-b border-[#EDF0ED]">
              <p className="text-xs font-medium text-[#55635B]">
                DietGuard Legal · Effective {EFFECTIVE_DATE}
              </p>
              <h1 className="font-serif text-3xl sm:text-4xl font-semibold text-[#141B17]">
                Privacy Policy
              </h1>
              <p className="text-sm sm:text-base text-[#4A554E] leading-relaxed max-w-2xl">
                DietGuard is built so you can screen menus privately without creating an account. This Privacy Policy explains what information you provide, how it is used, and your choices if you optionally sign in.
              </p>
            </header>

            <div className="space-y-7 text-sm sm:text-[15px] text-[#2B3730] leading-relaxed max-w-3xl">
              <section className="space-y-2">
                <h2 className="font-serif text-xl font-semibold text-[#141B17]">
                  1. Information We Collect &amp; How It Is Stored
                </h2>
                <ul className="list-disc pl-5 space-y-2">
                  <li>
                    <strong>Dietary Preferences &amp; Saved Items:</strong> Your selected diet profile, allergen exclusions, saved restaurants, and saved dishes are stored on your device so guests keep their preferences between visits.
                  </li>
                  <li>
                    <strong>Optional Google Sign-In:</strong> If you choose to sign in with Google, we receive your name, email address, and account identifier solely to sync your dietary exclusions and saved items across your devices. You may use DietGuard as a guest without signing in.
                  </li>
                  <li>
                    <strong>Session Identifiers:</strong> Temporary session credentials may be issued to protect search endpoints from automated abuse and keep services reliable.
                  </li>
                  <li>
                    <strong>Location Information:</strong> We may estimate an approximate city or region to pre-fill nearby searches. Precise device location (GPS) is accessed only when you click <em>Use GPS</em> or explicitly grant permission in your browser, and is used solely to find nearby restaurants.
                  </li>
                  <li>
                    <strong>Menu Photos (&ldquo;Scan Menu&rdquo;):</strong> Camera access activates only when you open the in-app viewfinder, and file uploads only access the photo(s) you explicitly select—DietGuard never accesses or scans your photo library. Menu images are processed solely to read dish names and ingredients and are not kept as raw photo files in our public directory.
                  </li>
                  <li>
                    <strong>Search Queries, Cached Menu Results &amp; Feedback:</strong> Non-personal restaurant menu summaries, search logs, and any feedback forms you submit may be retained to improve speed, prevent abuse, and fix inaccurate ingredient details.
                  </li>
                </ul>
              </section>

              <section className="space-y-2">
                <h2 className="font-serif text-xl font-semibold text-[#141B17]">
                  2. How We Use Information
                </h2>
                <p>
                  We use your inputs strictly to screen menus against your dietary and allergen rules, personalize your saved lists when signed in, protect against spam or automated scraping, and improve accuracy. <strong>We never sell your personal information or dietary profile to third parties.</strong>
                </p>
              </section>

              <section className="space-y-2">
                <h2 className="font-serif text-xl font-semibold text-[#141B17]">
                  3. Third-Party Service Providers
                </h2>
                <p>
                  To deliver verified addresses, authentication, and menu screening, DietGuard relies on trusted third-party service providers, each governed by its own terms and privacy policies:
                </p>
                <ul className="list-disc pl-5 space-y-1.5">
                  <li>
                    <strong>Cloud Hosting, Database &amp; Authentication Providers:</strong> Power optional Google Sign-In, secure session handling, and synced user preferences.
                  </li>
                  <li>
                    <strong>Google Maps:</strong> Provides verified restaurant addresses, place lookups, and map links, subject to Google&apos;s Privacy Policy and Maps Terms of Service.
                  </li>
                  <li>
                    <strong>Automated Search &amp; Menu-Analysis Providers:</strong> Process public restaurant information and submitted menu text or photos to identify dietary and allergen considerations.
                  </li>
                </ul>
              </section>

              <section className="space-y-2">
                <h2 className="font-serif text-xl font-semibold text-[#141B17]">
                  4. Browser Storage, Advertising &amp; Payments
                </h2>
                <p>
                  DietGuard uses standard browser storage to remember your preferences and session state. If DietGuard introduces advertising, affiliate links, or optional paid features in the future, third-party ad networks or payment processors may use cookies or device identifiers in accordance with applicable privacy laws. You can manage or clear cookies and site data anytime through your browser settings.
                </p>
              </section>

              <section className="space-y-2">
                <h2 className="font-serif text-xl font-semibold text-[#141B17]">
                  5. Data Retention, Your Rights &amp; Deletion Requests
                </h2>
                <p>
                  Temporary search caches expire automatically on a rolling schedule, and browser-stored preferences can be removed anytime by clearing site data. If you signed in with Google and would like your profile, saved restaurants, and saved dishes deleted, email us at{' '}
                  <a
                    href={`mailto:${CONTACT_EMAIL}?subject=DietGuard%20Data%20Deletion%20Request`}
                    className="font-semibold text-[#14532D] underline"
                  >
                    {CONTACT_EMAIL}
                  </a>{' '}
                  from your account email address.
                </p>
              </section>

              <section className="space-y-2">
                <h2 className="font-serif text-xl font-semibold text-[#141B17]">
                  6. Children&apos;s Privacy &amp; Policy Updates
                </h2>
                <p>
                  DietGuard is not directed to children under 13 (or under 16 where required by local law), and we do not knowingly collect personal data from children. We may update this Privacy Policy as features evolve; the effective date at the top reflects the latest revision.
                </p>
              </section>
            </div>
          </>
        ) : null}

        {page === 'terms' ? (
          <>
            <header className="space-y-2 pb-6 border-b border-[#EDF0ED]">
              <p className="text-xs font-medium text-[#55635B]">
                DietGuard Legal · Effective {EFFECTIVE_DATE}
              </p>
              <h1 className="font-serif text-3xl sm:text-4xl font-semibold text-[#141B17]">
                Terms of Use
              </h1>
              <p className="text-sm sm:text-base text-[#4A554E] leading-relaxed max-w-2xl">
                By accessing or using DietGuard, you agree to these Terms of Use. Please read Section 1 carefully regarding dietary, allergy, and religious food-safety verification.
              </p>
            </header>

            <div className="space-y-7 text-sm sm:text-[15px] text-[#2B3730] leading-relaxed max-w-3xl">
              <section className="p-4 sm:p-5 rounded-xl bg-[#FFFBEB] border border-[#FDE68A] space-y-2 text-[#78350F]">
                <h2 className="font-serif text-lg font-semibold text-[#92400E]">
                  1. Important Medical &amp; Dietary Safety Disclaimer
                </h2>
                <p className="text-sm leading-relaxed">
                  <strong>DietGuard provides informational menu guidance only and is NOT medical, nutritional, or religious legal advice.</strong> Menu breakdowns are generated from public sources, restaurant listings, automated ingredient analysis, and user-submitted scans. Restaurants regularly change recipes, cooking oils, cheese rennet, sauces, and kitchen prep practices without notice.
                </p>
                <p className="text-sm leading-relaxed">
                  If you have life-threatening or severe food allergies (such as peanuts, tree nuts, sesame, soy, wheat/gluten, or dairy), celiac disease, or follow strict religious dietary rules (Jain, Swaminarayan, Lacto-Vegetarian), <strong>you assume full responsibility for confirming every ingredient, shared fryer, cutting board, and utensil directly with your server or kitchen manager before ordering.</strong>
                </p>
              </section>

              <section className="space-y-2">
                <h2 className="font-serif text-xl font-semibold text-[#141B17]">
                  2. Eligibility &amp; Acceptable Use
                </h2>
                <p>You agree to use DietGuard responsibly and never to:</p>
                <ul className="list-disc pl-5 space-y-1.5">
                  <li>Run automated scrapers, bots, or bulk extraction scripts against our website, APIs, or stored results.</li>
                  <li>Attempt to bypass rate limits, authentication checks, or security controls.</li>
                  <li>Upload non-menu images, offensive material, malware, or intentionally misleading ingredient reports via Scan Menu or Feedback.</li>
                  <li>Copy, repackage, or resell DietGuard results as a competing service without written permission.</li>
                </ul>
              </section>

              <section className="space-y-2">
                <h2 className="font-serif text-xl font-semibold text-[#141B17]">
                  3. User Contributions (Scanned Menus &amp; Feedback)
                </h2>
                <p>
                  When you confirm and share a scanned menu or submit feedback, you represent that the information comes from a real restaurant menu you legitimately observed and grant DietGuard a worldwide, non-exclusive, royalty-free license to process, display, and update the resulting dish information for other diners.
                </p>
              </section>

              <section className="space-y-2">
                <h2 className="font-serif text-xl font-semibold text-[#141B17]">
                  4. Third-Party Links, Maps &amp; Trademarks
                </h2>
                <p>
                  DietGuard displays restaurant names, street addresses, public menu references, and Google Maps links solely to help you locate dining options. All restaurant trademarks, logos, and menu names belong to their respective owners. Inclusion in DietGuard does not imply endorsement or affiliation. Google Maps data is subject to Google&apos;s Maps/Earth Terms of Service.
                </p>
              </section>

              <section className="space-y-2">
                <h2 className="font-serif text-xl font-semibold text-[#141B17]">
                  5. Advertising, Sponsorships &amp; Paid Features
                </h2>
                <p>
                  DietGuard may display advertisements, sponsored placements, affiliate links, or offer optional paid features to support operating and hosting costs. Sponsored content or ads, if present, do not alter our dietary screening standards.
                </p>
              </section>

              <section className="space-y-2">
                <h2 className="font-serif text-xl font-semibold text-[#141B17]">
                  6. Disclaimer of Warranties &amp; Limitation of Liability
                </h2>
                <p>
                  DietGuard is provided &ldquo;AS IS&rdquo; and &ldquo;AS AVAILABLE&rdquo; without warranties of any kind regarding menu completeness, uninterrupted availability, or ingredient accuracy. To the maximum extent permitted by law, DietGuard and its operators shall not be liable for any indirect, incidental, consequential, or health-related damages arising from your reliance on menu results or restaurant dining decisions.
                </p>
              </section>

              <section className="space-y-2">
                <h2 className="font-serif text-xl font-semibold text-[#141B17]">
                  7. Changes &amp; Contact
                </h2>
                <p>
                  We may update, modify, or discontinue features or revise these Terms at any time. Questions about these Terms may be sent to{' '}
                  <a
                    href={`mailto:${CONTACT_EMAIL}?subject=DietGuard%20Terms%20Inquiry`}
                    className="font-semibold text-[#14532D] underline"
                  >
                    {CONTACT_EMAIL}
                  </a>
                  .
                </p>
              </section>
            </div>
          </>
        ) : null}

        {page === 'dmca' ? (
          <>
            <header className="space-y-2 pb-6 border-b border-[#EDF0ED]">
              <p className="text-xs font-medium text-[#55635B]">
                Intellectual Property &amp; Copyright · Updated {EFFECTIVE_DATE}
              </p>
              <h1 className="font-serif text-3xl sm:text-4xl font-semibold text-[#141B17]">
                DMCA Compliance
              </h1>
              <p className="text-sm sm:text-base text-[#4A554E] leading-relaxed max-w-2xl">
                DietGuard respects the intellectual property rights of restaurateurs, writers, photographers, and publishers, and complies with the Digital Millennium Copyright Act (17 U.S.C. &sect; 512).
              </p>
            </header>

            <div className="space-y-7 text-sm sm:text-[15px] text-[#2B3730] leading-relaxed max-w-3xl">
              <section className="space-y-2">
                <h2 className="font-serif text-xl font-semibold text-[#141B17]">
                  1. How DietGuard Handles Restaurant &amp; Menu Content
                </h2>
                <p>
                  DietGuard presents factual dietary and allergen screening notes (such as identifying whether a dish contains dairy, onion, garlic, peanuts, or gluten) based on publicly available restaurant information and user-submitted entries. We do not publish raw user menu photos in a public gallery, and we promptly review any takedown request involving copyrighted copy, descriptions, or links.
                </p>
              </section>

              <section className="space-y-2">
                <h2 className="font-serif text-xl font-semibold text-[#141B17]">
                  2. Filing a DMCA Takedown Notice
                </h2>
                <p>
                  If you believe content accessible on DietGuard infringes your copyright, please send a written notice containing all six statutory requirements under 17 U.S.C. &sect; 512(c)(3):
                </p>
                <ol className="list-decimal pl-5 space-y-2">
                  <li>
                    A physical or electronic signature of the copyright owner or an authorized representative.
                  </li>
                  <li>
                    Identification of the copyrighted work claimed to have been infringed.
                  </li>
                  <li>
                    Identification of the material on DietGuard to be removed or disabled, including the restaurant name, city/branch, or exact URL so we can locate it quickly.
                  </li>
                  <li>
                    Your contact information, including full name, mailing address, telephone number, and email address.
                  </li>
                  <li>
                    A statement that you have a good-faith belief that the disputed use is not authorized by the copyright owner, its agent, or the law.
                  </li>
                  <li>
                    A statement under penalty of perjury that the information in your notice is accurate and that you are the copyright owner or authorized to act on the owner&apos;s behalf.
                  </li>
                </ol>
              </section>

              <section className="space-y-2">
                <h2 className="font-serif text-xl font-semibold text-[#141B17]">
                  3. Designated DMCA Contact
                </h2>
                <div className="p-4 rounded-xl bg-[#FAFBF9] border border-[#DCE2DD] space-y-1.5 text-sm">
                  <p className="font-semibold text-[#141B17]">
                    DietGuard Copyright &amp; DMCA Agent
                  </p>
                  <p>
                    Email:{' '}
                    <a
                      href={`mailto:${CONTACT_EMAIL}?subject=DMCA%20Takedown%20Notice%20-%20DietGuard`}
                      className="font-semibold text-[#14532D] underline"
                    >
                      {CONTACT_EMAIL}
                    </a>
                  </p>
                  <p className="text-xs text-[#55635B]">
                    Please include &ldquo;DMCA Takedown Notice — DietGuard&rdquo; in the subject line for fastest review.
                  </p>
                </div>
              </section>

              <section className="space-y-2">
                <h2 className="font-serif text-xl font-semibold text-[#141B17]">
                  4. Counter-Notification &amp; Repeat Infringers
                </h2>
                <p>
                  If you submitted content that was removed in error or misidentified, you may send a counter-notice to the same email address with your signature, identification of the removed item, a statement under penalty of perjury of good-faith mistake, and consent to federal court jurisdiction under 17 U.S.C. &sect; 512(g)(3). In appropriate circumstances, DietGuard terminates accounts or access of repeat infringers.
                </p>
              </section>
            </div>
          </>
        ) : null}

        {page === 'support' ? (
          <>
            <header className="space-y-2 pb-6 border-b border-[#EDF0ED]">
              <p className="text-xs font-medium text-[#55635B]">
                Community &amp; Sponsorships · DietGuard
              </p>
              <h1 className="font-serif text-3xl sm:text-4xl font-semibold text-[#141B17]">
                Support DietGuard
              </h1>
              <p className="text-sm sm:text-base text-[#4A554E] leading-relaxed max-w-2xl">
                DietGuard was built so people managing medical food allergies and strict religious diets (Jain, Swaminarayan, Lacto-Vegetarian, and Dairy-Free) never have to guess at a restaurant table. Keeping live menu screening free for diners takes real community effort.
              </p>
            </header>

            <div className="space-y-8 text-sm sm:text-[15px] text-[#2B3730] leading-relaxed max-w-3xl">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="p-5 rounded-xl bg-[#FAFBF9] border border-[#DCE2DD] space-y-2">
                  <h2 className="font-serif text-lg font-semibold text-[#141B17]">
                    1. Scan Menus When You Dine
                  </h2>
                  <p className="text-xs sm:text-sm text-[#4A554E]">
                    Use the <strong>Scan Menu</strong> tab to snap photos of a restaurant&apos;s paper menu and confirm the match. Your contribution helps the next diner in your city get faster, clearer results.
                  </p>
                </div>

                <div className="p-5 rounded-xl bg-[#FAFBF9] border border-[#DCE2DD] space-y-2">
                  <h2 className="font-serif text-lg font-semibold text-[#141B17]">
                    2. Flag Ingredient Updates
                  </h2>
                  <p className="text-xs sm:text-sm text-[#4A554E]">
                    Notice a kitchen changed its fryer oil, sauce base, or cheese rennet? Send a quick note through Feedback so we can keep recommendations accurate and safe for everyone.
                  </p>
                </div>
              </div>

              <section className="p-5 rounded-xl bg-[#F3F8F4] border border-[#B8D4BE] space-y-3">
                <h2 className="font-serif text-lg font-semibold text-[#14532D]">
                  3. Share DietGuard With Friends &amp; Community Groups
                </h2>
                <p className="text-xs sm:text-sm text-[#3C4A42]">
                  The fastest way to support DietGuard is sharing it with someone who navigates allergies or strict vegetarian/Jain/Swaminarayan rules every week. Copy this ready-to-send WhatsApp or text message:
                </p>
                <div className="p-3.5 rounded-lg bg-white border border-[#DCE2DD] text-xs sm:text-sm text-[#141B17] leading-relaxed">
                  {SHARE_MESSAGE}
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={handleCopyShare}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#14532D] hover:bg-[#114224] rounded-lg cursor-pointer transition-colors"
                  >
                    {copiedShare ? (
                      <>
                        <Check className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Copied Message</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Copy Share Text</span>
                      </>
                    )}
                  </button>
                </div>
              </section>

              <section className="space-y-3">
                <h2 className="font-serif text-xl font-semibold text-[#141B17]">
                  4. Sponsor, Partner, or Help Fund Infrastructure
                </h2>
                <p>
                  Running live menu screening and location lookups relies on ongoing server and data infrastructure. If you are a vegetarian or allergy-friendly restaurant, community organization, or sponsor interested in supporting DietGuard, reach out directly:
                </p>
                <div className="flex flex-wrap items-center gap-3 pt-1">
                  <button
                    type="button"
                    onClick={onOpenFeedback}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-[#14532D] bg-white border border-[#B8D4BE] hover:bg-[#F3F8F4] rounded-lg cursor-pointer transition-colors"
                  >
                    <MessageSquarePlus className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Send Support Note / Feedback</span>
                  </button>
                  <a
                    href={`mailto:${CONTACT_EMAIL}?subject=Support%20or%20Partner%20with%20DietGuard`}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-[#3C4A42] bg-[#FAFBF9] border border-[#DCE2DD] hover:border-[#14532D] hover:text-[#14532D] rounded-lg transition-colors"
                  >
                    <Mail className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Email {CONTACT_EMAIL}</span>
                  </a>
                </div>
              </section>
            </div>
          </>
        ) : null}
      </article>
    </div>
  );
}
