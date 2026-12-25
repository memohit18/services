type Allergen = {
  /** Words people type for this allergy. */
  terms: string[];
  /** Words in the names of foods that contain it. */
  foods: string[];
};

/**
 * What a food's name does not say, e.g. that paneer is made from milk. When in
 * doubt a food is listed: a missing choice is safer than an allergic reaction.
 */
export const ALLERGENS: Allergen[] = [
  {
    terms: [
      ...['dairy', 'milk', 'lactose', 'casein', 'whey', 'curd', 'yogurt'],
      ...['paneer', 'cheese', 'butter', 'ghee', 'cream'],
    ],
    foods: [
      ...['milk', 'curd', 'dahi', 'yogurt', 'yoghurt', 'raita', 'chaas'],
      ...[
        'buttermilk',
        'lassi',
        'paneer',
        'cheese',
        'butter',
        'ghee',
        'makhani',
      ],
      ...['cream', 'malai', 'khoya', 'kheer', 'whey', 'shrikhand', 'rabri'],
      // Dals in the catalog are cooked in ghee, and bread is often made with milk.
      ...['dal', 'bread'],
    ],
  },
  {
    terms: ['nut', 'cashew', 'almond', 'walnut', 'pistachio'],
    foods: [
      ...['nut', 'almond', 'badam', 'cashew', 'kaju', 'walnut', 'akhrot'],
      ...['pistachio', 'pista', 'hazelnut', 'pecan'],
    ],
  },
  {
    terms: ['nut', 'peanut', 'groundnut', 'moongphali'],
    foods: ['peanut', 'groundnut', 'moongphali'],
  },
  {
    terms: ['gluten', 'wheat', 'celiac', 'coeliac', 'atta', 'maida'],
    foods: [
      ...['roti', 'chapati', 'phulka', 'paratha', 'naan', 'kulcha', 'puri'],
      ...['bhature', 'thepla', 'bread', 'pav', 'toast', 'sandwich', 'pizza'],
      ...['wheat', 'atta', 'maida', 'suji', 'sooji', 'rava', 'upma', 'daliya'],
      ...['pasta', 'noodle', 'samosa', 'biscuit', 'cake', 'barley', 'seitan'],
      // Oats are usually milled together with wheat.
      'oat',
    ],
  },
  {
    terms: ['soy', 'soya', 'soybean'],
    foods: ['soy', 'soya', 'soybean', 'tofu', 'edamame'],
  },
  {
    terms: ['egg'],
    foods: ['egg', 'omelette', 'omelet', 'mayonnaise', 'mayo'],
  },
  {
    terms: ['fish', 'seafood'],
    foods: [
      ...['fish', 'salmon', 'tuna', 'rohu', 'hilsa', 'surmai', 'pomfret'],
      ...['mackerel', 'sardine', 'anchovy'],
    ],
  },
  {
    terms: ['shellfish', 'seafood', 'prawn', 'shrimp', 'crab', 'crustacean'],
    foods: ['prawn', 'shrimp', 'crab', 'lobster', 'squid', 'oyster', 'mussel'],
  },
  {
    terms: ['chickpea', 'chana', 'besan', 'legume', 'pulse', 'lentil', 'bean'],
    foods: [
      'chana',
      'chole',
      'chickpea',
      'besan',
      'chilla',
      'dhokla',
      'hummus',
    ],
  },
  {
    terms: ['legume', 'pulse', 'lentil', 'dal', 'bean'],
    foods: [
      ...['dal', 'lentil', 'masoor', 'moong', 'toor', 'urad', 'sambar'],
      ...['idli', 'dosa', 'uttapam', 'vada', 'khichdi', 'papad'],
    ],
  },
  {
    terms: ['legume', 'pulse', 'bean'],
    foods: ['rajma', 'bean', 'lobia', 'pea', 'soya', 'soy', 'tofu', 'peanut'],
  },
  {
    terms: ['sesame', 'til'],
    foods: ['sesame', 'til', 'tahini', 'hummus'],
  },
];

/** Plant foods named after dairy ones. Almond milk is left out: badam milk is dairy. */
export const PLANT_BASED_NAMES =
  /\b(soya?|coconut|oat|vegan) (milk|curd|yogurt|yoghurt|cheese|paneer|butter|cream)\b|\b(peanut|almond|cashew|nut) (butter)\b/g;
