// Which Aisle a thing is in when nobody in the Family has said so: a plain list of
// words. It knows a whole name, one or many of it, and guesses nothing: "peanut
// butter" is no butter, and what is not here is under "Other", from where one press
// moves it for good.
import { isAisle, OTHER, type Aisle, type AisleInOrder } from "./aisles";
import { wordsOf } from "./taskRules";

const WORDS: Record<AisleInOrder, string> = {
  produce:
    "apple, apricot, arugula, asparagus, avocado, banana, basil, bean sprouts, beet, bell pepper, blackberry, blueberry, broccoli, brussels sprouts, cabbage, cantaloupe, carrot, cauliflower, celery, cherry, cherry tomato, chives, cilantro, clementine, corn on the cob, cucumber, dill, eggplant, fennel, fig, fresh herbs, fruit, garlic, ginger, grape, grapefruit, green beans, green onion, herbs, kale, kiwi, leek, lemon, lettuce, lime, mandarin, mango, melon, mint, mushroom, nectarine, onion, orange, parsley, parsnip, peach, pear, pepper, pineapple, plum, pomegranate, potato, pumpkin, radish, raspberry, red onion, rosemary, salad, scallion, shallot, spinach, squash, strawberry, sweet potato, tangerine, thyme, tofu, tomato, vegetables, watermelon, zucchini",
  bakery: "bagel, baguette, bread, brioche, bun, croissant, english muffin, flatbread, hamburger bun, hot dog bun, loaf of bread, muffin, naan, pita, pita bread, roll, rye bread, sandwich bread, sourdough, toast, tortilla, white bread, whole wheat bread, wrap",
  meat: "bacon, beef, chicken, chicken breast, chicken thigh, chicken wing, cod, deli meat, fish, ground beef, ground turkey, ham, hot dog, lamb, lunch meat, meat, meatball, minced meat, pork, pork chop, prosciutto, rib, salami, salmon, sausage, shrimp, steak, tilapia, turkey",
  dairy: "butter, buttermilk, cheddar, cheese, cottage cheese, cream, cream cheese, creme fraiche, crème fraîche, egg, feta, goat cheese, greek yogurt, grated cheese, half and half, heavy cream, margarine, milk, mozzarella, oat milk, parmesan, ricotta, shredded cheese, skim milk, sliced cheese, sour cream, soy milk, whipped cream, whipping cream, whole milk, yoghurt, yogurt",
  dry: "baking powder, baking soda, balsamic vinegar, barley, beans, black beans, black pepper, bouillon, bread crumbs, breadcrumbs, brown rice, brown sugar, canned corn, canned tomatoes, canned tuna, cereal, chickpeas, chili powder, cinnamon, coconut milk, coffee, cooking oil, cornflakes, cornstarch, couscous, cumin, curry powder, flour, granola, honey, hot sauce, jam, jelly, kidney beans, ketchup, lentils, maple syrup, mayo, mayonnaise, muesli, mustard, noodles, oatmeal, oats, oil, olive oil, olives, oregano, paprika, pasta, pasta sauce, peanut butter, pesto, pickles, powdered sugar, quinoa, raisins, ramen, rice, salsa, salt, soup, soy sauce, spaghetti, stock, stock cubes, sugar, syrup, tea, tea bags, tomato paste, tomato sauce, tuna, vanilla extract, vegetable oil, vinegar, yeast",
  snacks: "almonds, candy, cashews, chips, chocolate, cookie, cracker, granola bar, gum, gummy bears, licorice, marshmallows, mixed nuts, nuts, peanuts, pistachios, popcorn, potato chips, pretzel, rice cakes, tortilla chips, trail mix, walnuts",
  drinks: "apple juice, beer, cider, coke, cola, juice, lemonade, mineral water, orange juice, red wine, soda, sparkling water, tonic water, water, white wine, wine",
  household:
    "aluminum foil, baking paper, batteries, battery, bleach, candle, coffee filters, detergent, dish soap, dishwasher tablets, dishwasher pods, fabric softener, foil, freezer bags, garbage bags, glass cleaner, laundry detergent, light bulb, napkin, paper plates, paper towel, parchment paper, plastic wrap, sponge, toilet cleaner, toilet paper, trash bags, wax paper, ziploc bags",
  care: "band-aids, bandages, body lotion, body wash, conditioner, cotton balls, cotton swabs, deodorant, dental floss, diaper, floss, hand cream, hand soap, lotion, mouthwash, razor, razor blades, shampoo, shaving cream, shower gel, soap, sunscreen, tissues, toothbrush, toothpaste, wipes",
  frozen: "fish sticks, french fries, frozen berries, frozen corn, frozen fruit, frozen peas, frozen pizza, frozen spinach, frozen vegetables, frozen waffles, ice, ice cream, ice cubes, ice pops, peas, popsicle, sorbet",
};

const manyOf = (word: string) => [word, `${word}s`, `${word}es`, ...(word.endsWith("y") ? [`${word.slice(0, -1)}ies`] : [])];

const KNOWN = new Map(Object.entries(WORDS).flatMap(([aisle, words]) => words.split(", ").flatMap((word) => manyOf(wordsOf(word)).map((one) => [one, aisle as AisleInOrder] as const))));

// Where somebody put it, or else where the words say.
export const aisleOf = ({ words, aisle }: { words: string; aisle?: string }): Aisle => (isAisle(aisle) ? aisle : (KNOWN.get(words) ?? OTHER));
export const isKnownThing = (name: string): boolean => KNOWN.has(wordsOf(name));
