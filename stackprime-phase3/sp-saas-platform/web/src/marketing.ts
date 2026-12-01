// What the login page and the public homepage say about StackPrime. Links go to the marketing site
// (its canonical address has no "www"). Edit the wording here; no page code needs to change.

export const MARKETING_URL = 'https://stackprimeconsulting.com.ng';
export const site = (path: string) => `${MARKETING_URL}${path}`;

/** Systems the agents and tools run on. */
export const SYSTEMS = [
  { name: 'Windows', detail: '10, 11 and Server 2019 or newer' },
  { name: 'Ubuntu and Debian', detail: 'Intel/AMD and ARM64' },
  { name: 'RHEL, Rocky, Alma, Fedora', detail: 'Intel/AMD and ARM64' },
  { name: 'macOS', detail: '12 or newer, Intel and Apple Silicon' },
  { name: 'Other Linux', detail: 'Intel/AMD and ARM64' },
  { name: 'Containers', detail: 'Docker and Kubernetes' },
] as const;

export const BENEFITS = [
  {
    title: 'Know about problems before your users do',
    text: 'SP Fast Enterprise watches your network performance continuously, from more than one place, and alerts you when something drifts.',
  },
  {
    title: 'Find weaknesses on a schedule, not once a year',
    text: 'SP VAS Premium runs unlimited assessments and keeps the history, so you can show what changed and what you fixed.',
  },
  {
    title: 'One account for the whole team',
    text: 'Invite colleagues, give each person the right access, require two-step verification, and see who did what in an activity log.',
  },
  {
    title: 'Pay the way your business pays',
    text: 'Pay by card in naira or dollars, or ask for an invoice if you cannot pay by card. Access starts as soon as payment is confirmed.',
  },
] as const;

export const SERVICES = [
  { name: 'Cloud Computing', blurb: 'Cloud infrastructure built for where you are growing, not just where you are.', path: '/services/cloud-computing' },
  { name: 'DevOps Engineering', blurb: 'Reliable delivery pipelines, automated infrastructure, and releases you can trust.', path: '/services/devops-engineering' },
  { name: 'Cybersecurity', blurb: 'Standards-aligned security assessment, monitoring and governance.', path: '/services/cybersecurity' },
  { name: 'Networking & IT Infrastructure', blurb: 'Networks designed, built and documented properly.', path: '/services/networking-it-infrastructure' },
  { name: 'Linux Server Administration', blurb: 'Servers that are hardened and maintained, never an afterthought.', path: '/services/linux-server-administration' },
  { name: 'Software & Apps Development', blurb: 'Purpose-built software that solves real business problems.', path: '/services/software-apps-development' },
  { name: 'Intercom / VoIP Installation', blurb: 'Clear communication inside your building and beyond it.', path: '/services/intercom-voip-installation' },
  { name: 'Office and Home LAN/WAN', blurb: 'Cleanly cabled, properly secured networks that grow with you.', path: '/services/office-home-lan-wan-installation' },
  { name: 'CCTV Camera Installation', blurb: 'CCTV designed around your premises, power and budget.', path: '/services/cctv-camera-installation' },
] as const;

export const MORE = [
  { name: 'Training Academy', blurb: 'Live, virtual, interactive courses across our core technology domains.', path: '/training-academy' },
  { name: 'Web Solutions', blurb: 'Free browser tools: speed testing, VAPT assessment and file scanning.', path: '/web-solutions' },
  { name: 'Book a consultation', blurb: 'Talk to us about your environment and goals.', path: '/company/contact' },
] as const;

export interface Slide {
  id: string;
  kicker: string;
  title: string;
  lede: string;
  benefits: readonly string[];
  systems?: boolean;
  links?: readonly { label: string; href: string }[];
  cta?: { label: string; href: string };
}

export const SLIDES: readonly Slide[] = [
  {
    id: 'sp-fast',
    kicker: 'SP Fast Enterprise',
    title: 'Network performance intelligence for your whole organisation',
    lede: 'Stop guessing why the network feels slow. See it, prove it, and fix it.',
    benefits: [
      'Continuous monitoring, not a one-off speed test',
      'Measurements from more than one location',
      'Alerts when performance crosses the limits you set',
      'Reports that verify what your internet provider promised',
      'A shared dashboard for your team',
    ],
    systems: true,
    cta: { label: 'See SP Fast on our website', href: site('/saas-products') },
  },
  {
    id: 'sp-vas',
    kicker: 'SP VAS Premium',
    title: 'Vulnerability assessment without the limits',
    lede: 'Check your systems as often as you change them, and keep the evidence.',
    benefits: [
      'Unlimited assessments, with no scan cap',
      'Branded PDF reports with your organisation on the letterhead',
      'History and comparison, so progress is visible',
      'API access for your build and deployment pipelines',
      'Scheduled assessments from an agent on your own machines',
    ],
    systems: true,
    cta: { label: 'See SP VAS on our website', href: site('/saas-products') },
  },
  {
    id: 'platform',
    kicker: 'One platform',
    title: 'Run it all from one place',
    lede: 'Products, people, devices and billing, managed together.',
    benefits: [
      'Teams with roles: owner, billing admin, IT admin, standard user, auditor',
      'Two-step verification, and an activity log you can read',
      'Download installers, and see every enrolled device and whether it is online',
      'Pay in naira or dollars by card, or by invoice',
      'API keys for your own systems',
    ],
    systems: true,
  },
  {
    id: 'services',
    kicker: 'More from StackPrime',
    title: 'Consulting, installation and training from one Lagos team',
    lede: 'The software is one part of what we do.',
    benefits: [],
    links: [
      { label: 'Cybersecurity', href: site('/services/cybersecurity') },
      { label: 'Cloud Computing', href: site('/services/cloud-computing') },
      { label: 'DevOps Engineering', href: site('/services/devops-engineering') },
      { label: 'Networking & IT Infrastructure', href: site('/services/networking-it-infrastructure') },
      { label: 'Linux Server Administration', href: site('/services/linux-server-administration') },
      { label: 'Software & Apps Development', href: site('/services/software-apps-development') },
      { label: 'Training Academy', href: site('/training-academy') },
      { label: 'Web Solutions: free tools', href: site('/web-solutions') },
    ],
    cta: { label: 'Explore all services', href: site('/services') },
  },
];
