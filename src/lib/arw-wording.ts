// The Restaurant Weeks lines that used to be locked into the design (Dec 2026,
// Joe: Chef should be able to change any wording). Missing = this standard
// wording, which is what both templates in handoff-arw/ print on their own.
// Blank = Chef took that line off.
export interface ArwWording {
  dates?: string;
  price?: string;
  charity?: string;
  weekly?: { day: string; text: string }[];
  footnote?: string;
}

export const ARW_WORDING = {
  dates: 'August 28 – September 13, 2026',
  price: '50',
  charity: 'A portion of every dinner supports the Central Texas Food Bank.',
  weekly: [
    { day: 'Tues', text: 'Wines: $5 glass / $20 bottles. Bar only.' },
    { day: 'Wed', text: '25% of All Wine Bottles' },
    { day: 'Thurs', text: '$10 Signature Cocktails' },
  ],
  footnote: 'No split checks. · Gratuity of 22% for parties of 6 or more.',
};
