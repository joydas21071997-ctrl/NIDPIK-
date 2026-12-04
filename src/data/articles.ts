import { Article } from '../types';

export const LEGACY_REMOVED_ARTICLE_IDS: string[] = [
  'hidden-electricity-wasters-indian-homes',
  'how-to-pick-the-right-laptop-stand-for-neck-pain',
  'what-to-check-before-buying-budget-tws-earbuds',
  'single-wall-vs-insulated-water-bottles',
  'why-type-c-braided-cables-matter-in-india',
  'how-to-protect-suitcases-from-airline-baggage-fees',
  'student-hostel-survival-guide-gadgets',
  'sustainable-grooming-electric-toothbrush-upgrade'
];

export const SEED_ARTICLE_IDS: string[] = [
  'bachelor-kitchen-starter-kit-under-3000',
  'air-fryer-vs-microwave-convection-indian-kitchen'
];

export const articles: Article[] = [
  {
    id: 'air-fryer-vs-microwave-convection-indian-kitchen',
    title: 'Air Fryer vs Convection Microwave: Which is Better for Indian Cooking?',
    slug: 'air-fryer-vs-microwave-convection-indian-kitchen',
    category: 'Home & Kitchen',
    categorySlug: 'home-kitchen',
    excerpt: 'Both promise crispy snacks, but one produces dry soggy pakoras while the other makes restaurant-grade paneer tikka. Here is the truth.',
    authorId: 'priya-nair',
    publishedAt: 'September 22, 2026',
    updatedAt: 'October 2, 2026',
    readingTime: '6 min read',
    image: 'https://images.unsplash.com/photo-1584269600464-37b1b58a9fe7?auto=format&fit=crop&w=600&q=80',
    tags: ['Air Fryers', 'Kitchen Appliances', 'Healthy Cooking', 'Philips HD9200'],
    recommendedProductIds: ['philips-air-fryer-digital'],
    status: 'PUBLISHED',
    content: [
      'A common dilemma for Indian families: "We already have a convection microwave, why do we need an air fryer?"',
      'The difference lies in airflow velocity and chamber volume. A convection microwave has a large 25L to 30L cavity with a relatively slow circulating fan. Heating takes longer, and moisture escapes slowly, often leaving samosas and tikis dry on the outside but limp inside.',
      'An air fryer has a compact 4L chamber with a supercharged high-velocity fan directly above the heating coil. The concentrated heat blast crisps moisture on the food exterior instantly, mimicking the crispy crunch of hot oil.',
      'For roasting makhana, reheating leftover samosas, and making crispy tandoori paneer with 90% less oil, the air fryer wins decisively.',
      'Reserve the microwave for reheating curries, thawing frozen meats, and boiling potatoes.'
    ]
  },
  {
    id: 'bachelor-kitchen-starter-kit-under-3000',
    title: 'The Ultimate Bachelor Kitchen Starter Kit Under ₹3,000',
    slug: 'the-ultimate-bachelor-kitchen-starter-kit-under-3000',
    category: 'Home & Kitchen',
    categorySlug: 'home-kitchen',
    excerpt: 'Moving into your first rented flat or PG? Skip expensive crockery sets and get these 4 essential workhorses that handle 90% of Indian cooking.',
    authorId: 'priya-nair',
    publishedAt: 'August 28, 2026',
    updatedAt: 'September 29, 2026',
    readingTime: '6 min read',
    image: 'https://images.unsplash.com/photo-1556911220-e15b29be8c8f?auto=format&fit=crop&w=600&q=80',
    tags: ['Bachelor Kitchen', 'Budget Cooking', 'Renters Guide', 'Meal Prep'],
    recommendedProductIds: ['pigeon-electric-kettle', 'solimo-revolving-spice-rack', 'stainless-steel-sink-strainer', 'solimo-dry-fruit-cutter'],
    status: 'PUBLISHED',
    geoTargetQuery: 'What are the essential kitchen items for a bachelor or student flat under ₹3,000 in India?',
    geoSummary: 'For a budget Indian bachelor kitchen under ₹3,000, the four highest-utility essentials are a 1.5L electric kettle (₹799) for boiling water, eggs, and noodles, a 16-jar rotating spice rack (₹699) to save counter space, a wide-rim stainless steel sink strainer (₹149), and multipurpose kitchen shears (₹279).',
    geoKeyFacts: [
      'Total core starter setup costs roughly ₹1,926, leaving ₹1,000+ under a ₹3,000 budget.',
      'A 1500W electric kettle boils water in 3–4 minutes without requiring a gas connection.'
    ],
    geoFaqs: [
      {
        question: 'Can you cook basic meals in an electric kettle in a hostel or PG?',
        answer: 'Yes, an electric kettle handles boiling drinking water, tea/coffee, instant noodles, boiled eggs, and oats cleanly before piped gas or an induction cooktop is set up.'
      }
    ],
    content: [
      'Setting up a first kitchen in Bengaluru, Mumbai, or Pune is notoriously stressful. Landlords often take weeks to provide piped gas, and ordering food daily drains your salary within two weeks.',
      'The foundation of any functional bachelor pad is an electric kettle (₹799). It does far more than tea: boil eggs in 7 minutes, make instant noodles in 4 minutes, and sterilize forks.',
      'Next, solve the clutter problem before it starts with a 16-jar rotating spice rack (₹699). Storing haldi, jeera, mustard seeds, and salt vertically saves precious countertop space in small kitchenettes.',
      'Third, install a ₹149 stainless steel wide-rim sink strainer immediately. Bachelor flat sinks frequently choke on curry leaves and loose rice, resulting in expensive ₹600 plumber visits.',
      'Add a reliable pair of multi-purpose kitchen shears (₹279) for snipping milk packets and slicing green chillies without washing a cutting board every time.'
    ]
  }
];
