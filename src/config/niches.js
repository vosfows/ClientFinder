export const NICHES = [
  {
    id: 'salon',
    label: 'Hair & Beauty Salon',
    searchTerm: 'hair salon',
    aliases: ['salon', 'hair salon', 'beauty salon', 'hairdresser', 'parlor', 'nail salon'],
    osmQueries: [
      ['shop', 'hairdresser'],
      ['shop', 'beauty'],
    ],
    ctaKeywords: ['book now', 'book online', 'appointment', 'schedule', 'reserve', 'booking'],
    bookingLinks: ['calendly.com', 'fresha.com', 'setmore.com', 'simplybook', 'booksy.com', 'vagaro.com', 'timely'],
    ctaLabel: 'Book an Appointment',
    palette: { primary: '#9D174D', accent: '#F472B6', bg: '#FFF7FA', surface: '#FFFFFF', text: '#1F1721' },
    defaultServices: [
      { name: 'Signature Haircut & Styling', pricePhp: '₱450', description: 'Precision cut, wash, and blowout tailored to your look.' },
      { name: 'Hair Color & Balayage', pricePhp: '₱2,500', description: 'Ammonia-free color and dimensional highlights with gloss finish.' },
      { name: 'Keratin & Brazilian Blowout', pricePhp: '₱2,200', description: 'Frizz-free smoothing treatment built for humid PH weather.' },
    ],
  },
  {
    id: 'barbershop',
    label: 'Barbershop',
    searchTerm: 'barbershop',
    aliases: ['barbershop', 'barber shop', 'barber', 'grooming'],
    osmQueries: [['shop', 'hairdresser']],
    ctaKeywords: ['book now', 'book a chair', 'appointment', 'schedule', 'reserve', 'booking'],
    bookingLinks: ['calendly.com', 'fresha.com', 'setmore.com', 'simplybook', 'booksy.com', 'squires'],
    ctaLabel: 'Reserve Your Chair',
    palette: { primary: '#1E293B', accent: '#D97706', bg: '#F8FAFC', surface: '#FFFFFF', text: '#0F172A' },
    defaultServices: [
      { name: 'Executive Cut & Hot Towel', pricePhp: '₱350', description: 'Clean fade or classic cut with relaxing scalp massage.' },
      { name: 'Beard Trim & Straight Razor', pricePhp: '₱250', description: 'Sharp line-up with warm lather and soothing aftershave.' },
      { name: 'Full Grooming Package', pricePhp: '₱650', description: 'Haircut, beard sculpting, wash, and styling in one session.' },
    ],
  },
  {
    id: 'dental',
    label: 'Dental Clinic',
    searchTerm: 'dental clinic',
    aliases: ['dental', 'dental clinic', 'dentist', 'orthodontist', 'orthodontics'],
    osmQueries: [['amenity', 'dentist']],
    ctaKeywords: ['book appointment', 'schedule a visit', 'book now', 'appointment', 'consultation', 'online booking'],
    bookingLinks: ['calendly.com', 'seriousmd', 'nowserving', 'setmore.com', 'simplybook', 'zocdoc'],
    ctaLabel: 'Book Dental Consultation',
    palette: { primary: '#0F766E', accent: '#14B8A6', bg: '#F0FDFA', surface: '#FFFFFF', text: '#134E4A' },
    defaultServices: [
      { name: 'Oral Prophylaxis (Cleaning)', pricePhp: '₱1,000', description: 'Gentle deep cleaning and full dental checkup.' },
      { name: 'Teeth Whitening & Veneers', pricePhp: '₱6,500', description: 'Safe, natural-looking cosmetic brightening treatments.' },
      { name: 'Braces & Clear Aligners', pricePhp: '₱5,000 DP', description: 'Flexible monthly orthodontic plans for teens and adults.' },
    ],
  },
  {
    id: 'vet',
    label: 'Veterinary Clinic',
    searchTerm: 'veterinary clinic',
    aliases: ['vet', 'vet clinic', 'veterinary', 'veterinarian', 'animal clinic', 'animal hospital'],
    osmQueries: [['amenity', 'veterinary']],
    ctaKeywords: ['book appointment', 'book now', 'appointment', 'schedule', 'emergency', 'consultation'],
    bookingLinks: ['calendly.com', 'setmore.com', 'simplybook', 'petdesk', 'vetstoria'],
    ctaLabel: 'Schedule a Vet Visit',
    palette: { primary: '#1D4ED8', accent: '#38BDF8', bg: '#F0F9FF', surface: '#FFFFFF', text: '#0F172A' },
    defaultServices: [
      { name: 'Wellness Checkup & Deworming', pricePhp: '₱500', description: 'Complete physical exam and preventive care for dogs and cats.' },
      { name: 'Core Vaccinations', pricePhp: '₱650', description: '5-in-1, anti-rabies, and feline vaccines with digital record.' },
      { name: 'Diagnostics & Pet Grooming', pricePhp: '₱950', description: 'In-house lab tests, dental scaling, and gentle medicated baths.' },
    ],
  },
  {
    id: 'coffee_shop',
    label: 'Coffee Shop & Café',
    searchTerm: 'coffee shop',
    aliases: ['coffee', 'coffee shop', 'cafe', 'café', 'milk tea', 'bakery'],
    osmQueries: [['amenity', 'cafe']],
    ctaKeywords: ['menu', 'order online', 'order now', 'delivery', 'pickup', 'reserve a table', 'shop'],
    bookingLinks: ['foodpanda', 'grab.com', 'pickaroo', 'chatgenie', 'shopify', 'square.site', 'toasttab'],
    ctaLabel: 'View Menu & Order Ahead',
    palette: { primary: '#6B3E26', accent: '#D97706', bg: '#FDF8F3', surface: '#FFFFFF', text: '#2C1A10' },
    defaultServices: [
      { name: 'Signature Spanish Latte', pricePhp: '₱165', description: 'House-roasted espresso balanced with creamy condensed milk.' },
      { name: 'Matcha & Artisanal Teas', pricePhp: '₱175', description: 'Ceremonial-grade iced matcha whisked fresh to order.' },
      { name: 'All-Day Pastries & Brunch', pricePhp: '₱240', description: 'Warm croissants, waffles, and savory sourdough plates.' },
    ],
  },
  {
    id: 'restaurant',
    label: 'Restaurant',
    searchTerm: 'restaurant',
    aliases: ['restaurant', 'eatery', 'bistro', 'diner', 'grill', 'kitchen', 'food'],
    osmQueries: [['amenity', 'restaurant']],
    ctaKeywords: ['menu', 'order online', 'reserve', 'reservation', 'book a table', 'delivery', 'catering'],
    bookingLinks: ['eatigo', 'tablecheck', 'opentable', 'foodpanda', 'grab.com', 'pickaroo', 'chatgenie'],
    ctaLabel: 'See Menu & Reserve Table',
    palette: { primary: '#991B1B', accent: '#F59E0B', bg: '#FFFBF5', surface: '#FFFFFF', text: '#1C1917' },
    defaultServices: [
      { name: 'House Specialties & Bilao', pricePhp: '₱420', description: 'Freshly cooked signature dishes made for group sharing.' },
      { name: 'Table Reservations', pricePhp: 'Free Booking', description: 'Skip the line for family dinners, birthdays, and date nights.' },
      { name: 'Direct Pickup & Delivery', pricePhp: 'Same-Day', description: 'Order direct from our kitchen without marketplace markups.' },
    ],
  },
  {
    id: 'pet_shop',
    label: 'Pet Shop & Grooming',
    searchTerm: 'pet shop',
    aliases: ['pet shop', 'pet store', 'pet grooming', 'pet supplies', 'grooming'],
    osmQueries: [['shop', 'pet']],
    ctaKeywords: ['book grooming', 'shop now', 'order online', 'add to cart', 'catalog', 'appointment'],
    bookingLinks: ['calendly.com', 'setmore.com', 'shopify', 'shopee', 'lazada'],
    ctaLabel: 'Book Grooming or Shop Supplies',
    palette: { primary: '#047857', accent: '#F59E0B', bg: '#ECFDF5', surface: '#FFFFFF', text: '#064E3B' },
    defaultServices: [
      { name: 'Full Spa Grooming', pricePhp: '₱650', description: 'Bath, blow-dry, nail trim, ear cleaning, and breed-standard cut.' },
      { name: 'Premium Food & Treats', pricePhp: '₱320+', description: 'Curated dry, wet, and hypoallergenic nutrition for dogs and cats.' },
      { name: 'Same-Day Local Delivery', pricePhp: '₱99 Flat', description: 'Fast neighborhood drop-off for heavy food bags and litter.' },
    ],
  },
  {
    id: 'spa',
    label: 'Aesthetic & Wellness Spa',
    searchTerm: 'aesthetic clinic spa',
    aliases: ['spa', 'massage', 'aesthetic', 'derma', 'skin clinic', 'facial', 'wellness'],
    osmQueries: [
      ['shop', 'massage'],
      ['shop', 'beauty'],
    ],
    ctaKeywords: ['book now', 'book session', 'appointment', 'schedule', 'consultation', 'treatment menu'],
    bookingLinks: ['calendly.com', 'fresha.com', 'setmore.com', 'simplybook', 'mindbody'],
    ctaLabel: 'Book Your Session',
    palette: { primary: '#5B21B6', accent: '#C084FC', bg: '#FAF5FF', surface: '#FFFFFF', text: '#2E1065' },
    defaultServices: [
      { name: 'Signature Hydrating Facial', pricePhp: '₱1,200', description: 'Deep pore cleansing and calming serum infusion for glowing skin.' },
      { name: 'Full-Body Aromatherapy', pricePhp: '₱850', description: '60-minute Swedish or Ventosa relaxation massage.' },
      { name: 'Laser & Skin Rejuvenation', pricePhp: '₱2,500', description: 'Non-invasive treatments performed by trained specialists.' },
    ],
  },
  {
    id: 'ecommerce',
    label: 'Retail & E-Commerce',
    searchTerm: 'boutique shop',
    aliases: ['ecommerce', 'e-commerce', 'online store', 'boutique', 'retail', 'shop', 'store'],
    osmQueries: [
      ['shop', 'clothes'],
      ['shop', 'gift'],
    ],
    ctaKeywords: ['add to cart', 'shop now', 'checkout', 'catalog', 'order now', 'buy now', 'products'],
    bookingLinks: ['shopify', 'woocommerce', 'paymongo', 'gcash', 'maya', 'shopee', 'lazada'],
    ctaLabel: 'Browse Catalog & Order',
    palette: { primary: '#111827', accent: '#2563EB', bg: '#F9FAFB', surface: '#FFFFFF', text: '#111827' },
    defaultServices: [
      { name: 'Direct Online Catalog', pricePhp: '24/7 Store', description: 'Mobile-first product browsing with instant stock updates.' },
      { name: 'GCash, Maya & Card Checkout', pricePhp: 'Zero Hassle', description: 'Smooth local PH payments with automated order confirmations.' },
      { name: 'Nationwide Courier Tracking', pricePhp: 'LBC / J&T', description: 'Automatic shipping updates sent straight to your buyers.' },
    ],
  },
  {
    id: 'local_service',
    label: 'Local Business & CRM',
    searchTerm: 'local business',
    aliases: ['crm', 'local', 'local service', 'agency', 'clinic', 'gym', 'auto', 'repair', 'office'],
    osmQueries: [['office', 'company']],
    ctaKeywords: ['book', 'contact us', 'get a quote', 'request quote', 'schedule', 'inquire', 'appointment'],
    bookingLinks: ['calendly.com', 'hubspot', 'typeform', 'tally.so', 'setmore.com'],
    ctaLabel: 'Request a Quote or Booking',
    palette: { primary: '#1E3A8A', accent: '#0EA5E9', bg: '#F8FAFC', surface: '#FFFFFF', text: '#0F172A' },
    defaultServices: [
      { name: 'Fast Online Inquiries', pricePhp: '24/7 Capture', description: 'Turn visitors into qualified inquiries even after business hours.' },
      { name: 'Client Booking & Follow-Ups', pricePhp: 'Automated', description: 'Keep customer requests, schedules, and reminders organized in one place.' },
      { name: 'Verified Local Trust Profile', pricePhp: 'Mobile-Ready', description: 'Showcase real reviews, service pricing, and map directions clearly.' },
    ],
  },
];

export function getNichePreset(nicheKeyOrText) {
  const input = String(nicheKeyOrText || '').trim().toLowerCase();
  if (!input) return NICHES[NICHES.length - 1];

  const exact = NICHES.find((n) => n.id === input || n.label.toLowerCase() === input);
  if (exact) return exact;

  const aliasMatch = NICHES.find((n) =>
    n.aliases.some((alias) => input === alias || input.includes(alias) || alias.includes(input))
  );
  return aliasMatch || NICHES[NICHES.length - 1];
}
