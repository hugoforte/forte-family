// Which Aisle a thing is in when nobody in the Family has said so: a plain list of
// words. It knows a whole name, one or many of it, and guesses nothing: "peanut
// butter" is no butter, and what is not here is under "Other", from where one press
// moves it for good. A word for things of two Aisles is not here either: "pepper",
// "wipes", "peas" and "corn".
import { isAisle, OTHER, type Aisle, type AisleInOrder } from "./aisles";
import { wordsOf } from "./taskRules";

const WORDS: Record<AisleInOrder, string> = {
  produce:
    "apple, apricot, arugula, asparagus, avocado, baby carrot, baby spinach, banana, basil, bean sprouts, beet, bell pepper, blackberry, blueberry, broccoli, brussels sprouts, cabbage, cantaloupe, carrot, cauliflower, celery, cherry, cherry tomato, chives, cilantro, clementine, corn on the cob, cucumber, dill, eggplant, fennel, fig, fresh herbs, fruit, garlic, ginger, grape, grapefruit, grape tomato, green beans, green onion, green pepper, herbs, jalapeno, jalapeño, kale, kiwi, leek, lemon, lettuce, lime, mandarin, mango, melon, mushroom, nectarine, onion, orange, parsley, parsnip, peach, pear, peppers, pineapple, plum, pomegranate, potato, pumpkin, radish, raspberry, red onion, red pepper, romaine, romaine lettuce, rosemary, salad, scallion, shallot, spinach, squash, strawberry, sweet potato, tangerine, thyme, tofu, tomato, vegetables, watermelon, zucchini",
  bakery: "bagel, baguette, bread, brioche, bun, croissant, dinner roll, donut, english muffin, flatbread, hamburger bun, hot dog bun, loaf of bread, muffin, naan, pita, pita bread, roll, rye bread, sandwich bread, sourdough, toast, tortilla, wheat bread, white bread, whole wheat bread, wrap",
  meat: "bacon, beef, chicken, chicken breast, chicken thigh, chicken wing, cod, deli meat, fish, ground beef, ground turkey, ham, hot dog, lamb, lunch meat, meat, meatball, minced meat, pork, pork chop, prosciutto, rib, salami, salmon, sausage, shrimp, steak, tilapia, turkey",
  dairy:
    "almond milk, american cheese, butter, buttermilk, cheddar, cheddar cheese, cheese, coffee creamer, cottage cheese, cream, cream cheese, creme fraiche, crème fraîche, egg, feta, goat cheese, greek yogurt, grated cheese, half & half, half and half, heavy cream, margarine, milk, mozzarella, mozzarella cheese, oat milk, parmesan, parmesan cheese, ricotta, shredded cheese, skim milk, sliced cheese, sour cream, soy milk, string cheese, swiss cheese, whipped cream, whipping cream, whole milk, yoghurt, yogurt",
  dry: "applesauce, baking powder, baking soda, balsamic vinegar, barbecue sauce, barley, bbq sauce, beans, beef broth, black beans, black pepper, bouillon, bread crumbs, breadcrumbs, broth, brown rice, brown sugar, canned corn, canned tomatoes, canned tuna, cereal, chicken broth, chicken stock, chickpeas, chili powder, chocolate chips, cinnamon, coconut milk, coffee, cooking oil, cooking spray, cornflakes, cornstarch, couscous, cumin, curry powder, flour, granola, honey, hot sauce, jam, jelly, kidney beans, ketchup, lentils, mac & cheese, mac and cheese, macaroni, maple syrup, mayo, mayonnaise, muesli, mustard, noodles, oatmeal, oats, oil, olive oil, olives, oregano, pancake mix, paprika, pasta, pasta sauce, peanut butter, pesto, pickles, powdered sugar, quinoa, raisins, ramen, ranch dressing, rice, salad dressing, salsa, salt, soup, soy sauce, spaghetti, spaghetti sauce, stock, stock cubes, sugar, syrup, tea, tea bags, tomato paste, tomato sauce, tuna, vanilla extract, vegetable oil, vinegar, yeast",
  snacks: "almonds, candy, cashews, chips, chocolate, cookie, cracker, granola bar, gum, gummy bears, licorice, marshmallows, mints, mixed nuts, nuts, peanuts, pistachios, popcorn, potato chips, pretzel, rice cakes, tortilla chips, trail mix, walnuts",
  drinks: "apple juice, beer, cider, coke, cola, diet coke, ginger ale, iced tea, juice, lemonade, mineral water, orange juice, red wine, seltzer, soda, sparkling water, tonic water, water, white wine, wine",
  household:
    "aluminum foil, baking paper, batteries, battery, bleach, candle, coffee filters, detergent, dish soap, dishwasher tablets, dishwasher pods, dryer sheets, fabric softener, foil, freezer bags, garbage bags, glass cleaner, laundry detergent, light bulb, napkin, paper plates, paper towel, parchment paper, plastic wrap, sandwich bags, sponge, toilet cleaner, toilet paper, trash bags, wax paper, ziploc bags",
  care: "baby wipes, band-aids, bandages, body lotion, body wash, conditioner, cotton balls, cotton swabs, deodorant, dental floss, diaper, floss, hand cream, hand soap, lotion, mouthwash, q-tips, razor, razor blades, shampoo, shaving cream, shower gel, soap, sunscreen, tampons, tissues, toothbrush, toothpaste",
  frozen: "chicken nuggets, fish sticks, french fries, frozen berries, frozen corn, frozen fruit, frozen peas, frozen pizza, frozen spinach, frozen vegetables, frozen waffles, ice, ice cream, ice cubes, ice pops, popsicle, sorbet, tater tots",
};

const manyOf = (word: string) => [word, `${word}s`, `${word}es`, ...(word.endsWith("y") ? [`${word.slice(0, -1)}ies`] : [])];

const KNOWN = new Map(Object.entries(WORDS).flatMap(([aisle, words]) => words.split(", ").flatMap((word) => manyOf(wordsOf(word)).map((one) => [one, aisle as AisleInOrder] as const))));

// Where somebody put it, or else where the words say.
export const aisleOf = ({ words, aisle }: { words: string; aisle?: string }): Aisle => (isAisle(aisle) ? aisle : (KNOWN.get(words) ?? OTHER));
export const isKnownThing = (name: string): boolean => KNOWN.has(wordsOf(name));
// "Onion" and "onions" are one thing to buy. "Pepper" and "peppers" are two: the list
// knows only one of them.
export function isSameThing(name: string, other: string): boolean {
  const [a, b] = [wordsOf(name), wordsOf(other)];
  return KNOWN.get(a) === KNOWN.get(b) && (manyOf(a).includes(b) || manyOf(b).includes(a));
}

// Things by their names, which give the first that is the same thing without a look at
// each of them: the page of a stranger can name thousands.
export function thingsByName<T>() {
  const byWords = new Map<string, { at: number; name: string; thing: T }[]>();
  let count = 0;
  return {
    add(name: string, thing: T): void {
      const one = { at: count++, name, thing };
      for (const words of manyOf(wordsOf(name))) byWords.set(words, [...(byWords.get(words) ?? []), one]);
    },
    find(name: string): T | undefined {
      const near = manyOf(wordsOf(name)).flatMap((words) => byWords.get(words) ?? []);
      return near.filter((one) => isSameThing(one.name, name)).sort((a, b) => a.at - b.at)[0]?.thing;
    },
  };
}
