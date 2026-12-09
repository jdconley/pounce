/**
 * Terms of Use for Pounce and Pounce Pass (App Review Guideline 3.1.2), served at `/terms`.
 * Plain English, matching `/privacy`'s tone. Flagged for JD / counsel review before 1.5 submission.
 */
import { CACHE, CSP, docPage } from "./layout";

const BODY = `<h1>Pounce Terms of Use</h1>
<p class="updated">Last updated 8 December 2026</p>
<p>Pounce: Family Games is made by Conley Chaos LLC ("we"). By using Pounce on iPhone, iPad, Apple TV or the web at play.conleychaos.com, you agree to these terms.</p>

<h2>Playing Pounce</h2>
<ul>
<li>New players get a 14-day free trial with full access to every game, the TV table and the Daily Dish, with no payment method required.</li>
<li>After the trial, joining any table someone invites you to, finishing tables already started and playing Sniff each day remain free. Hosting new tables and playing all four Daily Dish puzzles and the family board require Pounce Pass.</li>
<li>Players who installed Pounce before Pounce Pass launched keep free lifetime access.</li>
</ul>

<h2>Pounce Pass, subscriptions and Lifetime</h2>
<ul>
<li><strong>Plans:</strong> Pounce Pass is offered as a monthly subscription, a yearly subscription or a one-time Lifetime purchase through the Apple App Store. Prices are shown in the app in your local currency before you buy.</li>
<li><strong>Apple billing:</strong> Payment is charged to your Apple Account when you confirm the purchase. Subscriptions renew automatically unless you cancel at least 24 hours before the end of the current period.</li>
<li><strong>Managing or canceling:</strong> You can manage or cancel a subscription at any time in your iPhone or iPad Settings, under your name, then Subscriptions.</li>
<li><strong>Family Sharing:</strong> Pounce Pass supports Apple Family Sharing, so one pass covers up to six people in your Apple Family Sharing group.</li>
<li><strong>Refunds:</strong> Purchases are billed by Apple and follow Apple's refund policies at reportaproblem.apple.com.</li>
<li><strong>Offer codes:</strong> Promotional and tester offer codes are redeemed through Apple's App Store redemption sheet and follow Apple's terms.</li>
</ul>

<h2>Conduct and kids</h2>
<ul>
<li>Pounce has no open chat and no public profiles. Please choose family-friendly player and table names.</li>
<li>Children under 13 use a limited version of Pounce and cannot start purchases. Teens (13 to 17) may request purchases using Apple's Ask to Buy.</li>
</ul>

<h2>Availability and contact</h2>
<p>We work to keep Pounce reliable, but the service is provided "as is" and we may update or retire games or features over time. Questions? Email <a href="mailto:support@conleychaos.com">support@conleychaos.com</a>. See our <a href="/privacy">Privacy Policy</a> for how we handle data.</p>`;

const HTML = docPage({
  title: "Pounce terms",
  head: '<meta name="description" content="Pounce Terms of Use: free trial, Pounce Pass subscriptions, Lifetime access, Apple Family Sharing, and conduct.">\n',
  body: BODY,
  current: "terms",
});

export function termsPage(): Response {
  return new Response(HTML, {
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": CACHE,
      "content-security-policy": CSP,
    },
  });
}
