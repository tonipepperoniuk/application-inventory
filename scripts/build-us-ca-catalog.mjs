#!/usr/bin/env node
/**
 * Builds seed/grocery_catalog_us_ca.json (combined US & Canada catalog) from
 * 100% free, legal public sources:
 *   1. USDA FoodData Central — Foundation Foods + SR Legacy (Public Domain / CC0)
 *   2. Open Food Facts Categories Taxonomy (categories.full.json, ODbL)
 *   3. Curated US/CA supermarket baseline (non-food aisles + North American staples)
 *
 * Output strictly conforms to Listi's 13-category, 27-unit schema with 0 blocking errors.
 *
 * Usage:
 *   node scripts/build-us-ca-catalog.mjs
 *   node scripts/build-us-ca-catalog.mjs --refresh-cache
 */
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const CACHE_DIR = path.resolve(process.cwd(), ".wrangler/tmp/open-data-cache");
const UK_SEED_PATH = path.resolve(process.cwd(), "seed/grocery_catalog_uk.json");
const OUT_PATH = path.resolve(process.cwd(), "seed/grocery_catalog_us_ca.json");
const USER_AGENT = "EffloresceCatalogCMS/1.0 (https://efflorescelabs.com)";

const USDA_FOUNDATION_URL =
  "https://fdc.nal.usda.gov/fdc-datasets/FoodData_Central_foundation_food_json_2024-10-31.zip";
const USDA_SR_LEGACY_URL =
  "https://fdc.nal.usda.gov/fdc-datasets/FoodData_Central_sr_legacy_food_json_2021-10-28.zip";
const OFF_CATEGORIES_URL =
  "https://static.openfoodfacts.org/data/taxonomies/categories.full.json";

const CATEGORIES = new Set([
  "Produce",
  "Bakery",
  "Dairy",
  "Meat",
  "Pantry",
  "Breakfast",
  "Snacks",
  "Drinks",
  "Beer, Wine & Spirits",
  "Frozen",
  "Household",
  "Personal Care",
  "Baby & Pet",
]);

const UNITS = new Set([
  "pcs", "bottle", "kg", "pack", "pot", "box", "loaf", "can", "bag", "jar", "tub",
  "punnet", "block", "roll", "carton", "multipack", "tube", "bunch", "wedge", "bar",
  "pouch", "ball", "spray", "pair", "tin", "tray", "sachet",
]);

const GENERIC_SYNONYM_BLOCKLIST = new Set([
  "sauce", "oil", "cream", "mix", "food", "fresh", "pack", "box", "bag", "tin", "can",
  "jar", "bottle", "frozen", "dried", "ground", "whole", "organic", "free", "range",
  "large", "small", "medium", "light", "dark", "white", "red", "green", "black", "brown",
  "sweet", "hot", "cold", "plain", "natural", "classic", "original", "mini", "extra",
  "salt", "powder", "juice", "water", "milk", "butter", "cheese", "meat", "fish",
  "chocolate", "sugar", "drink", "snack", "spread", "dip", "soup", "bread", "cake",
  "roll", "rolls", "bar", "bars", "pie", "wine", "beer", "tea", "coffee", "cleaner",
  "spray", "wash", "wipes", "liquid", "paper", "bags", "set", "kit", "gel", "tablets",
]);

// Curated North American (US & Canada) flagship catalog across all 13 aisles
const CURATED_US_CA = [
  // Produce
  ["Zucchini", "Produce", "pcs", ["courgette", "courgettes", "zucchinis"]],
  ["Eggplant", "Produce", "pcs", ["aubergine", "aubergines", "eggplants"]],
  ["Cilantro", "Produce", "bunch", ["fresh cilantro", "coriander leaves", "fresh coriander"]],
  ["Arugula", "Produce", "bag", ["rocket", "baby arugula"]],
  ["Green Onions", "Produce", "bunch", ["scallions", "spring onions", "scallion", "green onion"]],
  ["Red Bell Pepper", "Produce", "pcs", ["red pepper", "red bell peppers"]],
  ["Green Bell Pepper", "Produce", "pcs", ["green pepper", "green bell peppers"]],
  ["Yellow Bell Pepper", "Produce", "pcs", ["yellow pepper", "yellow bell peppers"]],
  ["Orange Bell Pepper", "Produce", "pcs", ["orange pepper", "orange bell peppers"]],
  ["Jalapeno Peppers", "Produce", "pcs", ["jalapeno", "jalapenos", "jalapeño"]],
  ["Poblano Peppers", "Produce", "pcs", ["poblano", "poblanos"]],
  ["Serrano Peppers", "Produce", "pcs", ["serrano", "serranos"]],
  ["Habanero Peppers", "Produce", "pcs", ["habanero", "habaneros"]],
  ["Roma Tomatoes", "Produce", "pcs", ["plum tomatoes", "roma tomato"]],
  ["Grape Tomatoes", "Produce", "punnet", ["grape tomato"]],
  ["Cherry Tomatoes", "Produce", "punnet", ["cherry tomato"]],
  ["Beefsteak Tomatoes", "Produce", "pcs", ["beefsteak tomato", "slicing tomatoes"]],
  ["Heirloom Tomatoes", "Produce", "pcs", ["heirloom tomato"]],
  ["Tomatillos", "Produce", "pcs", ["tomatillo"]],
  ["Russet Potatoes", "Produce", "bag", ["idaho potatoes", "baking potatoes", "russet potato"]],
  ["Yukon Gold Potatoes", "Produce", "bag", ["gold potatoes", "yellow potatoes"]],
  ["Red Potatoes", "Produce", "bag", ["baby red potatoes"]],
  ["Sweet Potatoes", "Produce", "pcs", ["sweet potato", "yams"]],
  ["Hass Avocados", "Produce", "pcs", ["avocado", "avocados"]],
  ["Bananas", "Produce", "bunch", ["banana"]],
  ["Honeycrisp Apples", "Produce", "bag", ["honeycrisp apple"]],
  ["Gala Apples", "Produce", "bag", ["gala apple"]],
  ["Fuji Apples", "Produce", "bag", ["fuji apple"]],
  ["Granny Smith Apples", "Produce", "bag", ["granny smith apple", "green apples"]],
  ["Bartlett Pears", "Produce", "pcs", ["pear", "pears"]],
  ["Navel Oranges", "Produce", "bag", ["orange", "oranges"]],
  ["Clementines", "Produce", "bag", ["cuties", "halos", "mandarin oranges", "tangerines"]],
  ["Lemons", "Produce", "pcs", ["lemon"]],
  ["Limes", "Produce", "pcs", ["lime"]],
  ["Grapefruit", "Produce", "pcs", ["ruby red grapefruit", "grapefruits"]],
  ["Strawberries", "Produce", "punnet", ["strawberry"]],
  ["Blueberries", "Produce", "punnet", ["blueberry"]],
  ["Raspberries", "Produce", "punnet", ["raspberry"]],
  ["Blackberries", "Produce", "punnet", ["blackberry"]],
  ["Red Seedless Grapes", "Produce", "bag", ["red grapes"]],
  ["Green Seedless Grapes", "Produce", "bag", ["green grapes"]],
  ["Cantaloupe", "Produce", "pcs", ["cantaloupe melon", "rockmelon"]],
  ["Honeydew Melon", "Produce", "pcs", ["honeydew"]],
  ["Watermelon", "Produce", "pcs", ["seedless watermelon"]],
  ["Pineapple", "Produce", "pcs", ["fresh pineapple"]],
  ["Mangoes", "Produce", "pcs", ["mango", "mangos"]],
  ["Peaches", "Produce", "pcs", ["peach"]],
  ["Nectarines", "Produce", "pcs", ["nectarine"]],
  ["Plums", "Produce", "pcs", ["plum"]],
  ["Cherries", "Produce", "bag", ["sweet cherries", "bing cherries"]],
  ["Kiwi", "Produce", "pcs", ["kiwifruit", "kiwis"]],
  ["Pomegranate", "Produce", "pcs", ["pomegranates"]],
  ["Baby Spinach", "Produce", "bag", ["spinach", "fresh spinach"]],
  ["Romaine Lettuce", "Produce", "pcs", ["romaine hearts"]],
  ["Iceberg Lettuce", "Produce", "pcs", ["iceberg"]],
  ["Spring Mix", "Produce", "box", ["mixed greens", "salad mix"]],
  ["Kale", "Produce", "bunch", ["curly kale", "lacinato kale", "dinosaur kale"]],
  ["Collard Greens", "Produce", "bunch", ["collards"]],
  ["Swiss Chard", "Produce", "bunch", ["rainbow chard", "chard"]],
  ["Mustard Greens", "Produce", "bunch", ["fresh mustard greens"]],
  ["Bok Choy", "Produce", "pcs", ["baby bok choy", "pak choi"]],
  ["Napa Cabbage", "Produce", "pcs", ["chinese cabbage"]],
  ["Green Cabbage", "Produce", "pcs", ["cabbage"]],
  ["Red Cabbage", "Produce", "pcs", ["purple cabbage"]],
  ["Broccoli Crowns", "Produce", "pcs", ["broccoli", "fresh broccoli"]],
  ["Cauliflower", "Produce", "pcs", ["cauliflower head"]],
  ["Brussels Sprouts", "Produce", "bag", ["brussel sprouts"]],
  ["Asparagus", "Produce", "bunch", ["fresh asparagus"]],
  ["Green Beans", "Produce", "bag", ["string beans", "snap beans"]],
  ["Sugar Snap Peas", "Produce", "bag", ["snap peas"]],
  ["Snow Peas", "Produce", "bag", ["mangetout"]],
  ["Corn on the Cob", "Produce", "pcs", ["sweet corn", "fresh corn"]],
  ["Baby Carrots", "Produce", "bag", ["baby cut carrots"]],
  ["Carrots", "Produce", "bag", ["carrot"]],
  ["Celery", "Produce", "bunch", ["celery hearts", "celery stalks"]],
  ["English Cucumber", "Produce", "pcs", ["cucumber", "cucumbers", "persian cucumbers"]],
  ["Yellow Onions", "Produce", "bag", ["yellow onion", "brown onions"]],
  ["White Onions", "Produce", "pcs", ["white onion"]],
  ["Red Onions", "Produce", "pcs", ["red onion", "purple onion"]],
  ["Vidalia Onions", "Produce", "bag", ["sweet onions", "sweet onion"]],
  ["Shallots", "Produce", "pcs", ["shallot"]],
  ["Garlic", "Produce", "pcs", ["garlic bulb", "fresh garlic"]],
  ["Ginger Root", "Produce", "pcs", ["fresh ginger", "ginger"]],
  ["White Mushrooms", "Produce", "punnet", ["button mushrooms"]],
  ["Cremini Mushrooms", "Produce", "punnet", ["baby bella mushrooms", "brown mushrooms"]],
  ["Portobello Mushrooms", "Produce", "pack", ["portabella mushrooms"]],
  ["Shiitake Mushrooms", "Produce", "pack", ["shiitake"]],
  ["Butternut Squash", "Produce", "pcs", ["butternut"]],
  ["Acorn Squash", "Produce", "pcs", ["acorn squashes"]],
  ["Spaghetti Squash", "Produce", "pcs", ["spaghetti squashes"]],
  ["Yellow Squash", "Produce", "pcs", ["summer squash"]],
  ["Beets", "Produce", "bunch", ["beetroot", "red beets"]],
  ["Radishes", "Produce", "bunch", ["radish"]],
  ["Rutabaga", "Produce", "pcs", ["swede"]],
  ["Turnips", "Produce", "pcs", ["turnip"]],
  ["Parsnips", "Produce", "bag", ["parsnip"]],
  ["Jicama", "Produce", "pcs", ["mexican turnip"]],
  ["Plantains", "Produce", "pcs", ["plantain"]],
  ["Fresh Basil", "Produce", "bunch", ["sweet basil"]],
  ["Fresh Parsley", "Produce", "bunch", ["italian parsley", "flat leaf parsley"]],
  ["Fresh Rosemary", "Produce", "pack", ["rosemary sprigs"]],
  ["Fresh Thyme", "Produce", "pack", ["thyme sprigs"]],
  ["Fresh Dill", "Produce", "bunch", ["dill weed"]],
  ["Fresh Mint", "Produce", "pack", ["mint leaves"]],
  ["Fresh Sage", "Produce", "pack", ["sage leaves"]],
  ["Chives", "Produce", "pack", ["fresh chives"]],

  // Dairy
  ["Whole Milk", "Dairy", "carton", ["vitamin d milk", "full fat milk"]],
  ["2% Milk", "Dairy", "carton", ["reduced fat milk", "two percent milk"]],
  ["1% Milk", "Dairy", "carton", ["low fat milk", "one percent milk"]],
  ["Skim Milk", "Dairy", "carton", ["fat free milk", "nonfat milk"]],
  ["Lactose-Free Milk", "Dairy", "carton", ["lactaid", "fairlife milk"]],
  ["Chocolate Milk", "Dairy", "carton", ["choco milk"]],
  ["Half and Half", "Dairy", "carton", ["half & half", "coffee cream"]],
  ["Heavy Whipping Cream", "Dairy", "carton", ["heavy cream", "whipping cream"]],
  ["Sour Cream", "Dairy", "tub", ["daisy sour cream"]],
  ["Greek Yogurt", "Dairy", "tub", ["chobani", "fage", "greek yoghurt"]],
  ["Plain Yogurt", "Dairy", "tub", ["natural yogurt", "plain yoghurt"]],
  ["Vanilla Yogurt", "Dairy", "tub", ["vanilla yoghurt"]],
  ["Cottage Cheese", "Dairy", "tub", ["small curd cottage cheese"]],
  ["Cream Cheese", "Dairy", "block", ["philadelphia cream cheese", "philly"]],
  ["Sharp Cheddar Cheese", "Dairy", "block", ["cheddar", "cheddar cheese", "shredded cheddar"]],
  ["Mild Cheddar Cheese", "Dairy", "block", ["mild cheddar"]],
  ["Monterey Jack Cheese", "Dairy", "block", ["monterey jack"]],
  ["Pepper Jack Cheese", "Dairy", "block", ["pepper jack"]],
  ["Colby Jack Cheese", "Dairy", "block", ["colby jack"]],
  ["Mozzarella Cheese", "Dairy", "pack", ["shredded mozzarella", "fresh mozzarella"]],
  ["String Cheese", "Dairy", "pack", ["mozzarella sticks"]],
  ["Provolone Cheese", "Dairy", "pack", ["provolone"]],
  ["Swiss Cheese", "Dairy", "pack", ["sliced swiss cheese"]],
  ["American Cheese", "Dairy", "pack", ["kraft singles", "cheese slices"]],
  ["Parmesan Cheese", "Dairy", "tub", ["parmigiano reggiano", "grated parmesan"]],
  ["Feta Cheese", "Dairy", "tub", ["crumbled feta"]],
  ["Goat Cheese", "Dairy", "roll", ["chevre"]],
  ["Ricotta Cheese", "Dairy", "tub", ["whole milk ricotta"]],
  ["Brie", "Dairy", "wedge", ["brie cheese"]],
  ["Salted Butter", "Dairy", "block", ["butter sticks", "kerrygold butter"]],
  ["Unsalted Butter", "Dairy", "block", ["sweet cream butter"]],
  ["Margarine", "Dairy", "tub", ["country crock", "earth balance"]],
  ["Large Eggs", "Dairy", "box", ["eggs", "dozen eggs", "cage free eggs"]],
  ["Egg Whites", "Dairy", "carton", ["liquid egg whites"]],
  ["Almond Milk", "Dairy", "carton", ["unsweetened almond milk", "almond breeze"]],
  ["Oat Milk", "Dairy", "carton", ["oatly", "chobani oat"]],
  ["Soy Milk", "Dairy", "carton", ["silk soy milk"]],
  ["Coffee Creamer", "Dairy", "bottle", ["coffee mate", "international delight"]],
  ["Hummus", "Dairy", "tub", ["sabra hummus", "houmous"]],
  ["Guacamole", "Dairy", "tub", ["wholly guacamole", "guac"]],
  ["Refrigerated Salsa", "Dairy", "tub", ["pico de gallo", "fresh salsa"]],
  ["Tofu", "Dairy", "pack", ["extra firm tofu", "silken tofu"]],
  ["Tempeh", "Dairy", "pack", ["organic tempeh"]],

  // Bakery
  ["White Sandwich Bread", "Bakery", "loaf", ["white bread", "wonder bread"]],
  ["Whole Wheat Bread", "Bakery", "loaf", ["wheat bread", "wholemeal bread"]],
  ["Multigrain Bread", "Bakery", "loaf", ["dave's killer bread", "12 grain bread"]],
  ["Sourdough Bread", "Bakery", "loaf", ["sourdough loaf", "sourdough"]],
  ["Rye Bread", "Bakery", "loaf", ["marbled rye"]],
  ["Hamburger Buns", "Bakery", "pack", ["burger buns", "brioche buns"]],
  ["Hot Dog Buns", "Bakery", "pack", ["hotdog buns"]],
  ["Hawaiian Sweet Rolls", "Bakery", "pack", ["king's hawaiian", "dinner rolls"]],
  ["Plain Bagels", "Bakery", "pack", ["bagels", "bagel"]],
  ["Everything Bagels", "Bakery", "pack", ["everything bagel"]],
  ["Cinnamon Raisin Bagels", "Bakery", "pack", ["raisin bagels"]],
  ["English Muffins", "Bakery", "pack", ["thomas english muffins"]],
  ["Flour Tortillas", "Bakery", "pack", ["burrito tortillas", "soft tortillas", "wraps"]],
  ["Corn Tortillas", "Bakery", "pack", ["taco tortillas"]],
  ["Pita Bread", "Bakery", "pack", ["pita pockets"]],
  ["Naan Bread", "Bakery", "pack", ["garlic naan", "naan"]],
  ["Croissants", "Bakery", "pack", ["butter croissants"]],
  ["French Baguette", "Bakery", "loaf", ["baguette", "french bread"]],
  ["Ciabatta Rolls", "Bakery", "pack", ["ciabatta"]],
  ["Cornbread", "Bakery", "pack", ["corn bread"]],
  ["Blueberry Muffins", "Bakery", "pack", ["muffins"]],
  ["Cinnamon Rolls", "Bakery", "pack", ["cinnamon buns"]],
  ["Donuts", "Bakery", "box", ["doughnuts", "glazed donuts"]],
  ["Apple Pie", "Bakery", "box", ["fresh apple pie"]],
  ["Pumpkin Pie", "Bakery", "box", ["fresh pumpkin pie"]],
  ["Cheesecake", "Bakery", "box", ["new york cheesecake"]],
  ["Croutons", "Bakery", "bag", ["caesar croutons"]],
  ["Panko Breadcrumbs", "Bakery", "box", ["panko", "breadcrumbs", "bread crumbs"]],
  ["Pizza Dough", "Bakery", "ball", ["fresh pizza dough"]],

  // Meat
  ["Ground Beef", "Meat", "kg", ["minced beef", "lean ground beef", "hamburger meat"]],
  ["Ground Turkey", "Meat", "kg", ["lean ground turkey"]],
  ["Ground Chicken", "Meat", "kg", ["minced chicken"]],
  ["Ground Pork", "Meat", "kg", ["minced pork"]],
  ["Chicken Breasts", "Meat", "kg", ["boneless skinless chicken breasts", "chicken breast"]],
  ["Chicken Thighs", "Meat", "kg", ["chicken thigh", "boneless chicken thighs"]],
  ["Chicken Drumsticks", "Meat", "kg", ["chicken legs"]],
  ["Chicken Wings", "Meat", "kg", ["buffalo wings", "party wings"]],
  ["Rotisserie Chicken", "Meat", "pcs", ["cooked whole chicken"]],
  ["Ribeye Steak", "Meat", "kg", ["ribeye"]],
  ["Sirloin Steak", "Meat", "kg", ["top sirloin"]],
  ["New York Strip Steak", "Meat", "kg", ["strip steak"]],
  ["Beef Chuck Roast", "Meat", "kg", ["pot roast"]],
  ["Beef Brisket", "Meat", "kg", ["brisket"]],
  ["Beef Stew Meat", "Meat", "kg", ["stewing beef"]],
  ["Pork Chops", "Meat", "kg", ["boneless pork chops"]],
  ["Pork Tenderloin", "Meat", "kg", ["pork loin"]],
  ["Pork Shoulder", "Meat", "kg", ["pork butt", "boston butt"]],
  ["Baby Back Ribs", "Meat", "kg", ["pork ribs", "spare ribs"]],
  ["Bacon", "Meat", "pack", ["thick cut bacon", "streaky bacon"]],
  ["Turkey Bacon", "Meat", "pack", ["smoked turkey bacon"]],
  ["Breakfast Sausage", "Meat", "pack", ["sausage links", "sausage patties", "jimmy dean"]],
  ["Italian Sausage", "Meat", "pack", ["sweet italian sausage", "hot italian sausage"]],
  ["Chorizo", "Meat", "pack", ["mexican chorizo", "spanish chorizo"]],
  ["Kielbasa", "Meat", "pack", ["polish sausage"]],
  ["Hot Dogs", "Meat", "pack", ["beef franks", "frankfurters", "wieners"]],
  ["Bratwurst", "Meat", "pack", ["brats", "johnsonville"]],
  ["Deli Turkey", "Meat", "pack", ["sliced turkey breast", "oven roasted turkey"]],
  ["Deli Ham", "Meat", "pack", ["sliced ham", "honey ham"]],
  ["Deli Roast Beef", "Meat", "pack", ["sliced roast beef"]],
  ["Salami", "Meat", "pack", ["genoa salami", "hard salami"]],
  ["Pepperoni", "Meat", "pack", ["sliced pepperoni"]],
  ["Prosciutto", "Meat", "pack", ["parma ham"]],
  ["Salmon Fillets", "Meat", "kg", ["atlantic salmon", "sockeye salmon"]],
  ["Smoked Salmon", "Meat", "pack", ["lox"]],
  ["Cod Fillets", "Meat", "kg", ["fresh cod"]],
  ["Tilapia Fillets", "Meat", "kg", ["tilapia"]],
  ["Shrimp", "Meat", "kg", ["raw shrimp", "prawns", "jumbo shrimp"]],
  ["Sea Scallops", "Meat", "kg", ["scallops"]],
  ["Crab Meat", "Meat", "tub", ["lump crab meat"]],

  // Pantry
  ["All-Purpose Flour", "Pantry", "bag", ["plain flour", "ap flour"]],
  ["Bread Flour", "Pantry", "bag", ["strong flour"]],
  ["Whole Wheat Flour", "Pantry", "bag", ["wholemeal flour"]],
  ["Almond Flour", "Pantry", "bag", ["ground almonds"]],
  ["Cornmeal", "Pantry", "bag", ["yellow cornmeal", "polenta"]],
  ["Cornstarch", "Pantry", "box", ["cornflour", "corn starch"]],
  ["Baking Powder", "Pantry", "tin", ["clabber girl"]],
  ["Baking Soda", "Pantry", "box", ["bicarbonate of soda", "arm & hammer baking soda"]],
  ["Active Dry Yeast", "Pantry", "pack", ["instant yeast", "bread yeast"]],
  ["Granulated Sugar", "Pantry", "bag", ["white sugar"]],
  ["Brown Sugar", "Pantry", "bag", ["light brown sugar", "dark brown sugar"]],
  ["Powdered Sugar", "Pantry", "bag", ["confectioners sugar", "icing sugar"]],
  ["Pure Maple Syrup", "Pantry", "bottle", ["maple syrup", "canadian maple syrup"]],
  ["Pancake Syrup", "Pantry", "bottle", ["aunt jemima", "pearl milling", "mrs butterworth"]],
  ["Honey", "Pantry", "bottle", ["raw honey", "wildflower honey"]],
  ["Agave Nectar", "Pantry", "bottle", ["agave syrup"]],
  ["Peanut Butter", "Pantry", "jar", ["jif", "skippy", "creamy peanut butter", "crunchy peanut butter"]],
  ["Almond Butter", "Pantry", "jar", ["creamy almond butter"]],
  ["Nutella", "Pantry", "jar", ["hazelnut spread", "chocolate hazelnut spread"]],
  ["Strawberry Jelly", "Pantry", "jar", ["strawberry jam", "smuckers"]],
  ["Grape Jelly", "Pantry", "jar", ["grape jam"]],
  ["Extra Virgin Olive Oil", "Pantry", "bottle", ["olive oil", "evoo"]],
  ["Vegetable Oil", "Pantry", "bottle", ["cooking oil"]],
  ["Canola Oil", "Pantry", "bottle", ["rapeseed oil"]],
  ["Avocado Oil", "Pantry", "bottle", ["pure avocado oil"]],
  ["Sesame Oil", "Pantry", "bottle", ["toasted sesame oil"]],
  ["Coconut Oil", "Pantry", "jar", ["virgin coconut oil"]],
  ["Cooking Spray", "Pantry", "spray", ["pam", "nonstick spray"]],
  ["Balsamic Vinegar", "Pantry", "bottle", ["balsamic"]],
  ["Apple Cider Vinegar", "Pantry", "bottle", ["acv", "bragg"]],
  ["White Vinegar", "Pantry", "bottle", ["distilled white vinegar"]],
  ["Rice Vinegar", "Pantry", "bottle", ["seasoned rice vinegar"]],
  ["Red Wine Vinegar", "Pantry", "bottle", ["wine vinegar"]],
  ["Soy Sauce", "Pantry", "bottle", ["kikkoman", "shoyu", "tamari"]],
  ["Worcestershire Sauce", "Pantry", "bottle", ["lea & perrins"]],
  ["Hot Sauce", "Pantry", "bottle", ["franks redhot", "tabasco", "cholula"]],
  ["Sriracha", "Pantry", "bottle", ["sriracha sauce"]],
  ["Ketchup", "Pantry", "bottle", ["heinz ketchup", "tomato ketchup"]],
  ["Yellow Mustard", "Pantry", "bottle", ["french's mustard"]],
  ["Dijon Mustard", "Pantry", "jar", ["grey poupon"]],
  ["Mayonnaise", "Pantry", "jar", ["hellmann's", "best foods", "duke's mayo", "mayo"]],
  ["Ranch Dressing", "Pantry", "bottle", ["hidden valley ranch", "ranch"]],
  ["Italian Dressing", "Pantry", "bottle", ["zesty italian dressing"]],
  ["Caesar Dressing", "Pantry", "bottle", ["creamy caesar dressing"]],
  ["BBQ Sauce", "Pantry", "bottle", ["barbecue sauce", "sweet baby ray's"]],
  ["Teriyaki Sauce", "Pantry", "bottle", ["teriyaki marinade"]],
  ["Marinara Sauce", "Pantry", "jar", ["pasta sauce", "rao's marinara", "spaghetti sauce"]],
  ["Alfredo Sauce", "Pantry", "jar", ["creamy alfredo"]],
  ["Basil Pesto", "Pantry", "jar", ["pesto", "green pesto"]],
  ["Tomato Paste", "Pantry", "can", ["tomato puree"]],
  ["Crushed Tomatoes", "Pantry", "can", ["san marzano tomatoes"]],
  ["Diced Tomatoes", "Pantry", "can", ["chopped tomatoes", "rotel"]],
  ["Canned Black Beans", "Pantry", "can", ["black beans"]],
  ["Canned Kidney Beans", "Pantry", "can", ["red kidney beans"]],
  ["Canned Pinto Beans", "Pantry", "can", ["pinto beans"]],
  ["Canned Chickpeas", "Pantry", "can", ["garbanzo beans", "chickpeas"]],
  ["Refried Beans", "Pantry", "can", ["old el paso refried beans"]],
  ["Baked Beans", "Pantry", "can", ["bush's baked beans"]],
  ["Canned Sweet Corn", "Pantry", "can", ["canned corn", "whole kernel corn"]],
  ["Canned Tuna", "Pantry", "can", ["starkist tuna", "bumble bee tuna", "tuna fish"]],
  ["Chicken Broth", "Pantry", "carton", ["chicken stock"]],
  ["Beef Broth", "Pantry", "carton", ["beef stock"]],
  ["Vegetable Broth", "Pantry", "carton", ["vegetable stock"]],
  ["Chicken Noodle Soup", "Pantry", "can", ["campbell's chicken noodle"]],
  ["Tomato Soup", "Pantry", "can", ["campbell's tomato soup"]],
  ["Cream of Mushroom Soup", "Pantry", "can", ["mushroom soup"]],
  ["Spaghetti", "Pantry", "box", ["spaghetti pasta", "barilla spaghetti"]],
  ["Penne", "Pantry", "box", ["penne rigate"]],
  ["Macaroni", "Pantry", "box", ["elbow macaroni"]],
  ["Fettuccine", "Pantry", "box", ["fettuccine pasta"]],
  ["Lasagna Noodles", "Pantry", "box", ["lasagna sheets"]],
  ["Ramen Noodles", "Pantry", "pack", ["instant ramen", "maruchan", "top ramen"]],
  ["Kraft Mac & Cheese", "Pantry", "box", ["kraft dinner", "mac and cheese", "macaroni and cheese"]],
  ["White Rice", "Pantry", "bag", ["long grain white rice"]],
  ["Brown Rice", "Pantry", "bag", ["whole grain brown rice"]],
  ["Jasmine Rice", "Pantry", "bag", ["thai jasmine rice"]],
  ["Basmati Rice", "Pantry", "bag", ["indian basmati rice"]],
  ["Quinoa", "Pantry", "bag", ["tri-color quinoa"]],
  ["Couscous", "Pantry", "box", ["moroccan couscous"]],
  ["Red Lentils", "Pantry", "bag", ["lentils", "green lentils"]],
  ["Kosher Salt", "Pantry", "box", ["diamond crystal", "morton kosher salt"]],
  ["Sea Salt", "Pantry", "jar", ["flaky sea salt"]],
  ["Black Peppercorns", "Pantry", "jar", ["black pepper", "cracked black pepper"]],
  ["Garlic Powder", "Pantry", "jar", ["granulated garlic"]],
  ["Onion Powder", "Pantry", "jar", ["granulated onion"]],
  ["Smoked Paprika", "Pantry", "jar", ["paprika"]],
  ["Chili Powder", "Pantry", "jar", ["chilli powder"]],
  ["Ground Cumin", "Pantry", "jar", ["cumin"]],
  ["Dried Oregano", "Pantry", "jar", ["oregano"]],
  ["Ground Cinnamon", "Pantry", "jar", ["cinnamon"]],
  ["Red Pepper Flakes", "Pantry", "jar", ["crushed red pepper", "chili flakes"]],
  ["Taco Seasoning", "Pantry", "sachet", ["taco seasoning mix"]],
  ["Everything Bagel Seasoning", "Pantry", "jar", ["everything seasoning"]],
  ["Vanilla Extract", "Pantry", "bottle", ["pure vanilla extract"]],
  ["Semi-Sweet Chocolate Chips", "Pantry", "bag", ["chocolate chips", "toll house"]],
  ["Sweetened Condensed Milk", "Pantry", "can", ["condensed milk"]],
  ["Evaporated Milk", "Pantry", "can", ["carnation milk"]],
  ["Canned Coconut Milk", "Pantry", "can", ["full fat coconut milk"]],
  ["Jarred Salsa", "Pantry", "jar", ["pace picante", "tostitos salsa", "chunky salsa"]],
  ["Dill Pickles", "Pantry", "jar", ["vlasic pickles", "claussen pickles", "pickles", "gherkins"]],
  ["Black Olives", "Pantry", "can", ["sliced black olives"]],
  ["Green Olives", "Pantry", "jar", ["stuffed olives"]],
  ["Pancake Mix", "Pantry", "box", ["bisquick", "kodiak cakes"]],
  ["Brownie Mix", "Pantry", "box", ["ghirardelli brownie mix"]],
  ["Taco Shells", "Pantry", "box", ["crunchy taco shells", "old el paso"]],

  // Breakfast
  ["Rolled Oats", "Breakfast", "tub", ["quaker oats", "old fashioned oats", "porridge oats"]],
  ["Instant Oatmeal", "Breakfast", "box", ["oatmeal packets"]],
  ["Steel-Cut Oats", "Breakfast", "tub", ["irish oats"]],
  ["Grits", "Breakfast", "box", ["quick grits", "stone ground grits"]],
  ["Cheerios", "Breakfast", "box", ["honey nut cheerios"]],
  ["Corn Flakes", "Breakfast", "box", ["kellogg's corn flakes"]],
  ["Frosted Flakes", "Breakfast", "box", ["frosties"]],
  ["Rice Krispies", "Breakfast", "box", ["rice crispies"]],
  ["Raisin Bran", "Breakfast", "box", ["kellogg's raisin bran"]],
  ["Granola", "Breakfast", "bag", ["honey granola"]],
  ["Cinnamon Toast Crunch", "Breakfast", "box", ["ctc cereal"]],
  ["Pop-Tarts", "Breakfast", "box", ["toaster pastries", "poptarts"]],
  ["Granola Bars", "Breakfast", "box", ["nature valley", "chewy granola bars"]],
  ["Protein Bars", "Breakfast", "box", ["clif bars", "quest bars", "rxbar"]],
  ["Ground Coffee", "Breakfast", "can", ["folgers", "maxwell house", "tim hortons coffee"]],
  ["Whole Bean Coffee", "Breakfast", "bag", ["starbucks coffee beans", "peet's coffee"]],
  ["K-Cup Coffee Pods", "Breakfast", "box", ["k cups", "keurig pods", "coffee pods"]],
  ["Cold Brew Coffee", "Breakfast", "bottle", ["stok cold brew"]],
  ["Black Tea Bags", "Breakfast", "box", ["lipton tea", "red rose tea", "orange pekoe"]],
  ["Green Tea Bags", "Breakfast", "box", ["green tea"]],
  ["Chamomile Tea", "Breakfast", "box", ["camomile tea", "herbal tea"]],
  ["Peppermint Tea", "Breakfast", "box", ["mint tea"]],
  ["Hot Cocoa Mix", "Breakfast", "box", ["swiss miss", "hot chocolate mix"]],

  // Snacks
  ["Potato Chips", "Snacks", "bag", ["lay's", "ruffles", "kettle chips", "crisps"]],
  ["Tortilla Chips", "Snacks", "bag", ["tostitos", "corn chips"]],
  ["Doritos", "Snacks", "bag", ["nacho cheese doritos"]],
  ["Cheetos", "Snacks", "bag", ["cheese puffs"]],
  ["Pringles", "Snacks", "tube", ["pringles chips"]],
  ["Pretzels", "Snacks", "bag", ["snyder's pretzels", "pretzel sticks"]],
  ["Microwave Popcorn", "Snacks", "box", ["orville redenbacher", "skinny pop", "popcorn"]],
  ["Ritz Crackers", "Snacks", "box", ["butter crackers"]],
  ["Saltine Crackers", "Snacks", "box", ["saltines", "premium crackers"]],
  ["Graham Crackers", "Snacks", "box", ["honey maid"]],
  ["Goldfish Crackers", "Snacks", "bag", ["pepperidge farm goldfish"]],
  ["Cheez-Its", "Snacks", "box", ["cheez it", "cheese crackers"]],
  ["Triscuits", "Snacks", "box", ["woven wheat crackers"]],
  ["Wheat Thins", "Snacks", "box", ["wheat crackers"]],
  ["Oreo Cookies", "Snacks", "pack", ["oreos"]],
  ["Chips Ahoy", "Snacks", "pack", ["chocolate chip cookies"]],
  ["Trail Mix", "Snacks", "bag", ["gorp"]],
  ["Mixed Nuts", "Snacks", "jar", ["planters mixed nuts"]],
  ["Roasted Almonds", "Snacks", "bag", ["blue diamond almonds"]],
  ["Cashews", "Snacks", "jar", ["roasted cashews"]],
  ["Peanuts", "Snacks", "jar", ["salted peanuts"]],
  ["Pistachios", "Snacks", "bag", ["wonderful pistachios"]],
  ["Beef Jerky", "Snacks", "bag", ["jack link's", "jerky"]],
  ["Fruit Snacks", "Snacks", "box", ["welch's fruit snacks", "gushers"]],
  ["Applesauce Pouches", "Snacks", "box", ["gogo squeez", "applesauce"]],
  ["Raisins", "Snacks", "box", ["sun-maid raisins"]],
  ["Dried Cranberries", "Snacks", "bag", ["craisins"]],
  ["Rice Cakes", "Snacks", "pack", ["quaker rice cakes"]],
  ["Reese's Peanut Butter Cups", "Snacks", "pack", ["reese's"]],
  ["M&Ms", "Snacks", "bag", ["peanut m&ms"]],
  ["Snickers", "Snacks", "bar", ["snickers bar"]],
  ["Kit Kat", "Snacks", "bar", ["kitkat"]],
  ["Hershey's Chocolate Bar", "Snacks", "bar", ["hershey's"]],
  ["Gummy Bears", "Snacks", "bag", ["haribo", "sour patch kids"]],
  ["Marshmallows", "Snacks", "bag", ["jet-puffed marshmallows"]],
  ["Chewing Gum", "Snacks", "pack", ["trident", "orbit gum"]],
  ["Ketchup Chips", "Snacks", "bag", ["lay's ketchup chips"]],
  ["All-Dressed Chips", "Snacks", "bag", ["ruffles all dressed"]],

  // Drinks
  ["Bottled Water", "Drinks", "multipack", ["spring water", "purified water", "dasani", "poland spring"]],
  ["Sparkling Water", "Drinks", "multipack", ["lacroix", "bubly", "topo chico", "perrier"]],
  ["Club Soda", "Drinks", "bottle", ["soda water", "seltzer water"]],
  ["Tonic Water", "Drinks", "bottle", ["schweppes tonic"]],
  ["Ginger Ale", "Drinks", "multipack", ["canada dry", "schweppes ginger ale"]],
  ["Root Beer", "Drinks", "multipack", ["a&w root beer", "barq's"]],
  ["Coca-Cola", "Drinks", "multipack", ["coke", "cola"]],
  ["Diet Coke", "Drinks", "multipack", ["coke zero"]],
  ["Pepsi", "Drinks", "multipack", ["diet pepsi"]],
  ["Sprite", "Drinks", "multipack", ["7up", "lemon lime soda"]],
  ["Dr Pepper", "Drinks", "multipack", ["dr. pepper"]],
  ["Mountain Dew", "Drinks", "multipack", ["mtn dew"]],
  ["Lemonade", "Drinks", "carton", ["minute maid lemonade", "simply lemonade"]],
  ["Iced Tea", "Drinks", "bottle", ["sweet tea", "arizona iced tea", "gold peak"]],
  ["Orange Juice", "Drinks", "carton", ["tropicana", "simply orange", "oj"]],
  ["Apple Juice", "Drinks", "bottle", ["mott's apple juice", "apple cider"]],
  ["Cranberry Juice", "Drinks", "bottle", ["ocean spray"]],
  ["Coconut Water", "Drinks", "carton", ["vita coco"]],
  ["Kombucha", "Drinks", "bottle", ["gt's kombucha"]],
  ["Gatorade", "Drinks", "multipack", ["powerade", "sports drink"]],
  ["Red Bull", "Drinks", "can", ["energy drink", "monster energy"]],
  ["Ginger Beer", "Drinks", "multipack", ["goslings ginger beer", "reed's"]],
  ["Clamato", "Drinks", "bottle", ["clamato juice", "caesar mix"]],

  // Beer, Wine & Spirits
  ["Light Beer", "Beer, Wine & Spirits", "multipack", ["bud light", "miller lite", "coors light", "michelob ultra"]],
  ["Lager", "Beer, Wine & Spirits", "multipack", ["corona", "modelo", "heineken", "molson canadian", "labatt blue"]],
  ["Craft IPA", "Beer, Wine & Spirits", "multipack", ["india pale ale", "hazy ipa", "sierra nevada"]],
  ["Wheat Beer", "Beer, Wine & Spirits", "multipack", ["blue moon", "hefeweizen"]],
  ["Stout", "Beer, Wine & Spirits", "multipack", ["guinness", "porter"]],
  ["Hard Cider", "Beer, Wine & Spirits", "multipack", ["angry orchard", "strongbow"]],
  ["Hard Seltzer", "Beer, Wine & Spirits", "multipack", ["white claw", "truly"]],
  ["Non-Alcoholic Beer", "Beer, Wine & Spirits", "multipack", ["athletic brewing", "heineken 0.0"]],
  ["Cabernet Sauvignon", "Beer, Wine & Spirits", "bottle", ["cabernet", "red wine"]],
  ["Pinot Noir", "Beer, Wine & Spirits", "bottle", ["burgundy wine"]],
  ["Merlot", "Beer, Wine & Spirits", "bottle", ["merlot wine"]],
  ["Malbec", "Beer, Wine & Spirits", "bottle", ["argentine malbec"]],
  ["Chardonnay", "Beer, Wine & Spirits", "bottle", ["white wine"]],
  ["Sauvignon Blanc", "Beer, Wine & Spirits", "bottle", ["sauv blanc"]],
  ["Pinot Grigio", "Beer, Wine & Spirits", "bottle", ["pinot gris"]],
  ["Rosé Wine", "Beer, Wine & Spirits", "bottle", ["rose wine"]],
  ["Prosecco", "Beer, Wine & Spirits", "bottle", ["sparkling wine"]],
  ["Champagne", "Beer, Wine & Spirits", "bottle", ["brut champagne"]],
  ["Vodka", "Beer, Wine & Spirits", "bottle", ["tito's vodka", "grey goose", "smirnoff"]],
  ["Gin", "Beer, Wine & Spirits", "bottle", ["hendrick's", "tanqueray", "bombay sapphire"]],
  ["White Rum", "Beer, Wine & Spirits", "bottle", ["bacardi", "spiced rum", "captain morgan"]],
  ["Tequila", "Beer, Wine & Spirits", "bottle", ["patron", "casamigos", "espolon", "mezcal"]],
  ["Bourbon", "Beer, Wine & Spirits", "bottle", ["maker's mark", "woodford reserve", "jim beam", "jack daniels"]],
  ["Canadian Whisky", "Beer, Wine & Spirits", "bottle", ["crown royal", "rye whiskey"]],
  ["Scotch Whisky", "Beer, Wine & Spirits", "bottle", ["single malt scotch", "johnnie walker"]],
  ["Irish Whiskey", "Beer, Wine & Spirits", "bottle", ["jameson"]],
  ["Irish Cream", "Beer, Wine & Spirits", "bottle", ["baileys"]],
  ["Aperol", "Beer, Wine & Spirits", "bottle", ["campari"]],

  // Frozen
  ["Frozen Peas", "Frozen", "bag", ["frozen green peas"]],
  ["Frozen Corn", "Frozen", "bag", ["frozen sweet corn"]],
  ["Frozen Broccoli", "Frozen", "bag", ["frozen broccoli florets"]],
  ["Frozen Spinach", "Frozen", "bag", ["chopped frozen spinach"]],
  ["Frozen Mixed Vegetables", "Frozen", "bag", ["frozen veggies"]],
  ["Frozen Edamame", "Frozen", "bag", ["shelled edamame"]],
  ["Frozen Strawberries", "Frozen", "bag", ["frozen berry"]],
  ["Frozen Blueberries", "Frozen", "bag", ["wild frozen blueberries"]],
  ["Frozen Mixed Berries", "Frozen", "bag", ["smoothie berries"]],
  ["Frozen Mango", "Frozen", "bag", ["frozen mango chunks"]],
  ["Frozen Pizza", "Frozen", "box", ["digiorno", "red baron", "tombstone"]],
  ["Frozen French Fries", "Frozen", "bag", ["ore-ida fries", "oven fries", "curly fries"]],
  ["Tater Tots", "Frozen", "bag", ["potato tots"]],
  ["Frozen Hash Browns", "Frozen", "bag", ["hash brown patties"]],
  ["Frozen Waffles", "Frozen", "box", ["eggo waffles", "eggos"]],
  ["Frozen Burritos", "Frozen", "pack", ["amy's burritos"]],
  ["Frozen Dumplings", "Frozen", "bag", ["potstickers", "gyoza"]],
  ["Frozen Chicken Nuggets", "Frozen", "bag", ["tyson chicken nuggets", "chicken tenders"]],
  ["Frozen Fish Sticks", "Frozen", "box", ["gorton's fish sticks", "fish fingers"]],
  ["Frozen Veggie Burgers", "Frozen", "box", ["morningstar", "beyond burger", "impossible burger"]],
  ["Frozen Meatballs", "Frozen", "bag", ["italian meatballs"]],
  ["Vanilla Ice Cream", "Frozen", "tub", ["ice cream", "haagen-dazs", "ben & jerry's"]],
  ["Chocolate Ice Cream", "Frozen", "tub", ["choco ice cream"]],
  ["Sorbet", "Frozen", "tub", ["talenti gelato", "gelato"]],
  ["Popsicles", "Frozen", "box", ["ice pops", "outshine bars"]],
  ["Ice Cream Sandwiches", "Frozen", "box", ["ice cream bars"]],
  ["Whipped Topping", "Frozen", "tub", ["cool whip"]],
  ["Ice Cubes", "Frozen", "bag", ["bag of ice"]],

  // Household
  ["Paper Towels", "Household", "multipack", ["bounty", "kitchen roll", "paper towel"]],
  ["Toilet Paper", "Household", "multipack", ["charmin", "cottonelle", "scott toilet paper", "toilet roll"]],
  ["Facial Tissues", "Household", "box", ["kleenex", "tissues"]],
  ["Paper Napkins", "Household", "pack", ["napkins"]],
  ["Paper Plates", "Household", "pack", ["chinet", "dixie plates"]],
  ["Aluminum Foil", "Household", "roll", ["reynolds wrap", "tin foil", "aluminium foil"]],
  ["Plastic Wrap", "Household", "roll", ["saran wrap", "cling film", "glad press'n seal"]],
  ["Parchment Paper", "Household", "roll", ["baking paper"]],
  ["Wax Paper", "Household", "roll", ["waxed paper"]],
  ["Ziploc Freezer Bags", "Household", "box", ["gallon bags", "freezer bags", "ziploc"]],
  ["Sandwich Bags", "Household", "box", ["snack bags"]],
  ["Trash Bags", "Household", "box", ["glad trash bags", "hefty", "garbage bags", "bin bags"]],
  ["Dish Soap", "Household", "bottle", ["dawn dish soap", "palmolive", "washing up liquid"]],
  ["Dishwasher Detergent Pods", "Household", "tub", ["cascade pods", "finish pods", "dishwasher tablets"]],
  ["Rinse Aid", "Household", "bottle", ["jet-dry"]],
  ["Laundry Detergent", "Household", "bottle", ["tide", "tide pods", "persil", "gain", "all detergent"]],
  ["Fabric Softener", "Household", "bottle", ["downy", "snuggle"]],
  ["Dryer Sheets", "Household", "box", ["bounce dryer sheets"]],
  ["Stain Remover", "Household", "spray", ["oxiclean", "shout"]],
  ["Bleach", "Household", "bottle", ["clorox", "clorox bleach"]],
  ["Disinfecting Wipes", "Household", "tub", ["clorox wipes", "lysol wipes"]],
  ["All-Purpose Cleaner", "Household", "spray", ["mrs meyer's", "method cleaner", "fabuloso"]],
  ["Glass Cleaner", "Household", "spray", ["windex"]],
  ["Toilet Bowl Cleaner", "Household", "bottle", ["lysol toilet cleaner"]],
  ["Kitchen Sponges", "Household", "pack", ["scotch-brite", "scrub daddy"]],
  ["Air Freshener", "Household", "spray", ["febreze", "glade"]],
  ["Scented Candles", "Household", "jar", ["candles"]],
  ["AA Batteries", "Household", "pack", ["duracell", "energizer", "batteries"]],
  ["AAA Batteries", "Household", "pack", ["triple a batteries"]],
  ["Light Bulbs", "Household", "pack", ["led bulbs"]],
  ["Coffee Filters", "Household", "pack", ["basket coffee filters"]],
  ["Charcoal", "Household", "bag", ["kingsford charcoal"]],

  // Personal Care
  ["Shampoo", "Personal Care", "bottle", ["pantene", "head & shoulders", "dove shampoo"]],
  ["Hair Conditioner", "Personal Care", "bottle", ["conditioner"]],
  ["Body Wash", "Personal Care", "bottle", ["dove body wash", "old spice", "shower gel"]],
  ["Bar Soap", "Personal Care", "multipack", ["dove soap", "irish spring"]],
  ["Liquid Hand Soap", "Personal Care", "bottle", ["softsoap", "hand wash"]],
  ["Hand Sanitizer", "Personal Care", "bottle", ["purell"]],
  ["Toothpaste", "Personal Care", "tube", ["crest", "colgate", "sensodyne"]],
  ["Toothbrush", "Personal Care", "pcs", ["oral-b", "toothbrushes"]],
  ["Dental Floss", "Personal Care", "pack", ["floss picks", "glide floss"]],
  ["Mouthwash", "Personal Care", "bottle", ["listerine"]],
  ["Deodorant", "Personal Care", "pcs", ["antiperspirant", "secret deodorant", "degree"]],
  ["Razors", "Personal Care", "pack", ["gillette", "venus razors"]],
  ["Shaving Cream", "Personal Care", "can", ["shaving gel", "barbasol"]],
  ["Face Wash", "Personal Care", "bottle", ["cerave", "cetaphil", "facial cleanser"]],
  ["Body Lotion", "Personal Care", "bottle", ["aveeno", "eucerin", "moisturizer"]],
  ["Lip Balm", "Personal Care", "pcs", ["chapstick", "burt's bees"]],
  ["Sunscreen", "Personal Care", "bottle", ["sunblock", "neutrogena sunscreen", "spf"]],
  ["Cotton Swabs", "Personal Care", "box", ["q-tips", "cotton buds"]],
  ["Cotton Balls", "Personal Care", "bag", ["cotton rounds", "cotton pads"]],
  ["Tampons", "Personal Care", "box", ["tampax", "kotex"]],
  ["Sanitary Pads", "Personal Care", "pack", ["always pads", "panty liners"]],
  ["Band-Aids", "Personal Care", "box", ["adhesive bandages", "plasters"]],
  ["Ibuprofen", "Personal Care", "bottle", ["advil", "motrin"]],
  ["Acetaminophen", "Personal Care", "bottle", ["tylenol", "paracetamol"]],
  ["Allergy Relief", "Personal Care", "box", ["zyrtec", "claritin", "benadryl", "antihistamine"]],
  ["Cold & Flu Medicine", "Personal Care", "box", ["dayquil", "nyquil", "mucinex"]],
  ["Cough Drops", "Personal Care", "bag", ["halls", "ricola"]],
  ["Antacid", "Personal Care", "bottle", ["tums", "pepto bismol"]],
  ["Multivitamins", "Personal Care", "bottle", ["vitamins", "vitamin d", "vitamin c"]],
  ["Contact Lens Solution", "Personal Care", "bottle", ["saline solution"]],

  // Baby & Pet
  ["Diapers", "Baby & Pet", "box", ["pampers", "huggies", "nappies"]],
  ["Pull-Ups", "Baby & Pet", "pack", ["training pants"]],
  ["Baby Wipes", "Baby & Pet", "pack", ["waterwipes", "huggies wipes"]],
  ["Diaper Rash Cream", "Baby & Pet", "tube", ["desitin", "aquaphor baby"]],
  ["Baby Formula", "Baby & Pet", "tub", ["similac", "enfamil"]],
  ["Baby Food Pouches", "Baby & Pet", "pouch", ["gerber", "plum organics", "baby food"]],
  ["Baby Shampoo", "Baby & Pet", "bottle", ["johnson's baby wash", "baby wash"]],
  ["Dry Dog Food", "Baby & Pet", "bag", ["purina dog chow", "blue buffalo", "dog kibble", "dog food"]],
  ["Wet Dog Food", "Baby & Pet", "can", ["canned dog food"]],
  ["Dog Treats", "Baby & Pet", "bag", ["milk-bone", "greenies", "dog biscuits"]],
  ["Dog Poop Bags", "Baby & Pet", "pack", ["waste bags"]],
  ["Dry Cat Food", "Baby & Pet", "bag", ["purina cat chow", "cat kibble", "cat food"]],
  ["Wet Cat Food", "Baby & Pet", "can", ["fancy feast", "friskies", "canned cat food"]],
  ["Cat Treats", "Baby & Pet", "pouch", ["temptations cat treats"]],
  ["Cat Litter", "Baby & Pet", "box", ["tidy cats", "arm & hammer cat litter", "kitty litter"]],
];

const USDA_CAT_MAP = {
  "Vegetables and Vegetable Products": "Produce",
  "Fruits and Fruit Juices": "Produce",
  "Dairy and Egg Products": "Dairy",
  "Baked Products": "Bakery",
  "Beef Products": "Meat",
  "Poultry Products": "Meat",
  "Pork Products": "Meat",
  "Lamb, Veal, and Game Products": "Meat",
  "Finfish and Shellfish Products": "Meat",
  "Sausages and Luncheon Meats": "Meat",
  "Cereal Grains and Pasta": "Pantry",
  "Legumes and Legume Products": "Pantry",
  "Nut and Seed Products": "Pantry",
  "Spices and Herbs": "Pantry",
  "Fats and Oils": "Pantry",
  "Soups, Sauces, and Gravies": "Pantry",
  "Sweets": "Snacks",
  "Snacks": "Snacks",
  "Breakfast Cereals": "Breakfast",
  "Beverages": "Drinks",
  "Baby Foods": "Baby & Pet",
};

const USDA_SKIP_RE =
  /[0-9]|--|[()[\]/\\;:!?*]|\b(fast food|restaurant|mcdonald|burger king|wendy|kfc|taco bell|pizza hut|domino|subway|denny|applebee|olive garden|cracker barrel|chilis|tgi friday|babyfood|infant formula|unprepared|prepared|cooked|boiled|braised|broiled|roasted|grilled|fried|baked|steamed|stewed|microwaved|reheated|separable|trimmed|choice|select|prime|composite|retail cuts|all grades|usda|commodity|commercial|homemade|institutional|school lunch|drained|solids|liquids|with salt|without salt|no salt|reduced sodium|low sodium|regular pack|water pack|oil pack|heavy syrup|light syrup|flesh and skin|flesh only|raw and cooked|enriched|unenriched|fortified|unfortified|dry mix|ready-to-eat|ready-to-serve|frozen concentrate|from concentrate)\b/i;

function extractZipJson(buffer) {
  let eocdOffset = -1;
  for (let i = buffer.length - 22; i >= Math.max(0, buffer.length - 65557); i--) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) throw new Error("Invalid ZIP archive");
  const cdOffset = buffer.readUInt32LE(eocdOffset + 16);
  const totalEntries = buffer.readUInt16LE(eocdOffset + 10);
  let offset = cdOffset;
  for (let i = 0; i < totalEntries; i++) {
    if (buffer.readUInt32LE(offset) !== 0x02014b50) break;
    const method = buffer.readUInt16LE(offset + 10);
    const compSize = buffer.readUInt32LE(offset + 20);
    const nameLen = buffer.readUInt16LE(offset + 28);
    const extraLen = buffer.readUInt16LE(offset + 30);
    const commentLen = buffer.readUInt16LE(offset + 32);
    const localOffset = buffer.readUInt32LE(offset + 42);
    const fileName = buffer.toString("utf8", offset + 46, offset + 46 + nameLen);
    if (fileName.endsWith(".json")) {
      const lNameLen = buffer.readUInt16LE(localOffset + 26);
      const lExtraLen = buffer.readUInt16LE(localOffset + 28);
      const start = localOffset + 30 + lNameLen + lExtraLen;
      const slice = buffer.subarray(start, start + compSize);
      const out = method === 8 ? zlib.inflateRawSync(slice) : slice;
      return JSON.parse(out.toString("utf8"));
    }
    offset += 46 + nameLen + extraLen + commentLen;
  }
  throw new Error("No JSON file found in ZIP");
}

async function fetchWithCache(url, filename, refresh) {
  const cachePath = path.join(CACHE_DIR, filename);
  if (!refresh && fs.existsSync(cachePath)) {
    return fs.readFileSync(cachePath);
  }
  console.log(`Downloading ${url}...`);
  const res = await fetch(url, { headers: { "User-Agent": USER_AGENT } });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  const buf = Buffer.from(await res.arrayBuffer());
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  fs.writeFileSync(cachePath, buf);
  return buf;
}

function toTitleCase(str) {
  const minor = new Set(["and", "of", "in", "with", "for", "the", "a", "an", "on"]);
  return str
    .trim()
    .split(/\s+/)
    .map((w, i) => {
      const l = w.toLowerCase();
      if (i > 0 && minor.has(l)) return l;
      return l.charAt(0).toUpperCase() + l.slice(1);
    })
    .join(" ");
}

const USDA_PREFIX_STRIP = new Set([
  "nuts",
  "seeds",
  "spices",
  "alcoholic beverage",
  "beverages",
  "candies",
  "snacks",
  "cereals",
  "cereals ready-to-eat",
  "fish",
  "crustaceans",
  "mollusks",
  "game meat",
  "poultry",
]);

const USDA_DROP_QUALIFIERS_RE =
  /^(?:raw|fresh|dried|frozen|canned|all varieties|all types|all commercial varieties|all colors|mixed species|regular|plain|standard|unbleached|bleached|shelled|unshelled|whole|pitted|unpitted)$/i;

function cleanUsdaDescription(desc, usdaCat) {
  if (!desc || USDA_SKIP_RE.test(desc)) return null;
  let parts = desc.split(",").map((p) => p.trim()).filter(Boolean);
  if (parts.length === 0 || parts.length > 3) return null;

  // Strip USDA's leading taxonomy prefix ("Nuts, almonds" -> ["almonds"], "Spices, anise seed" -> ["anise seed"])
  if (parts.length >= 2 && USDA_PREFIX_STRIP.has(parts[0].toLowerCase())) {
    parts = parts.slice(1);
  }

  const isFrozen = parts.some((p) => /^frozen$/i.test(p));
  const isCanned = parts.some((p) => /^canned$/i.test(p));
  const isDried = parts.some((p) => /^dried$/i.test(p));

  const qualifiers = parts.slice(1).filter((q) => !USDA_DROP_QUALIFIERS_RE.test(q));
  if (qualifiers.length > 1) return null;

  let base = parts[0];
  if (qualifiers.length === 1 && qualifiers[0].split(/\s+/).length <= 2) {
    base = `${qualifiers[0]} ${base}`;
  }
  if (isFrozen && !/^frozen\b/i.test(base)) base = `Frozen ${base}`;
  else if (isCanned && !/^canned\b/i.test(base)) base = `Canned ${base}`;
  else if (isDried && !/^dried\b/i.test(base)) base = `Dried ${base}`;

  base = base.replace(/\s+/g, " ").trim();
  if (base.length < 3 || base.length > 42) return null;
  if (USDA_SKIP_RE.test(base)) return null;
  if (/\b(all varieties|all types|alcoholic beverage|mixed species)\b/i.test(base)) return null;

  let category = USDA_CAT_MAP[usdaCat] || null;
  if (!category) return null;
  if (isFrozen) category = "Frozen";
  else if (isCanned || isDried) {
    if (category === "Produce" || category === "Meat") category = "Pantry";
  }
  if (/\b(juice|nectar|lemonade|soda|cola|water)\b/i.test(base)) category = "Drinks";
  if (/\b(wine|beer|ale|lager|vodka|gin|rum|whiskey|whisky|bourbon|tequila|brandy|liqueur|cider)\b/i.test(base) && !/\b(vinegar|ginger|root)\b/i.test(base)) {
    category = "Beer, Wine & Spirits";
  }

  return { name: toTitleCase(base), category };
}

function inferUnit(name, category) {
  const n = name.toLowerCase();
  if (/\b(canned)\b/.test(n)) return "can";
  if (category === "Produce") {
    if (/\b(berr|cherr|grape|mushroom)\b/.test(n)) return "punnet";
    if (/\b(banana|cilantro|parsley|basil|mint|dill|chive|asparagus|celery|kale|chard|collard|radish|beet)\b/.test(n)) return "bunch";
    if (/\b(spinach|arugula|potato|carrot|onion|sprout|bean|pea)\b/.test(n)) return "bag";
    return "pcs";
  }
  if (category === "Beer, Wine & Spirits") {
    return /\b(beer|lager|ale|ipa|stout|cider|seltzer)\b/.test(n) ? "multipack" : "bottle";
  }
  if (category === "Drinks") return /\b(juice)\b/.test(n) ? "carton" : "bottle";
  if (category === "Bakery") return /\b(bread|loaf|baguette)\b/.test(n) ? "loaf" : "pack";
  if (category === "Dairy") {
    if (/\b(milk|cream|half)\b/.test(n)) return "carton";
    if (/\b(yogurt|cottage|sour cream|ricotta|hummus|guacamole)\b/.test(n)) return "tub";
    if (/\b(cheese|butter)\b/.test(n)) return "block";
    return "pack";
  }
  if (category === "Meat") return /\b(steak|roast|breast|thigh|ground|chop|fillet|shrimp|rib)\b/.test(n) ? "kg" : "pack";
  if (category === "Frozen") return /\b(ice cream|gelato|sorbet)\b/.test(n) ? "tub" : "bag";
  if (category === "Pantry") {
    if (/\b(oil|vinegar|syrup|sauce|ketchup|mustard|dressing|extract)\b/.test(n)) return "bottle";
    if (/\b(jam|jelly|butter|salsa|pickle|olive|pesto|spice|powder|dried)\b/.test(n)) return "jar";
    if (/\b(flour|sugar|rice|quinoa|lentil|chip)\b/.test(n)) return "bag";
    if (/\b(broth|stock)\b/.test(n)) return "carton";
    return "pack";
  }
  if (category === "Breakfast") return /\b(coffee|oats|granola)\b/.test(n) ? "bag" : "box";
  if (category === "Snacks") return /\b(chip|popcorn|pretzel|nut|almond|cashew|jerky|mix)\b/.test(n) ? "bag" : "box";
  return "pack";
}

function singularPluralFallback(name) {
  const lower = name.toLowerCase();
  if (lower.endsWith("ies") && lower.length > 4) return `${lower.slice(0, -3)}y`;
  if (lower.endsWith("s") && !lower.endsWith("ss") && lower.length > 3) return lower.slice(0, -1);
  if (lower.endsWith("y") && !/[aeiou]y$/.test(lower)) return `${lower.slice(0, -1)}ies`;
  return `${lower}s`;
}

// UK-only brands / retailers excluded when localizing shared staples to US & Canada
const UK_ONLY_BRAND_RE =
  /\b(tesco|sainsbury|asda|morrison|waitrose|marks\s*&\s*spencer|m&s|ocado|co-op|iceland|warburtons|hovis|kingsmill|mr kipling|bird'?s eye|mcvitie|walkers|branston|marmite|bovril|colman'?s|robinsons|ribena|irn[- ]?bru|lucozade|yorkshire tea|pg tips|fairy|persil|domestos|dettol|vanish|bisto|oxo|sharwood|patak|ambrosia|muller|yeo valley|cathedral city|dairylea|lurpak|hobnobs|jaffa cakes|twiglets|wotsits|quavers|hula hoops|mini cheddars|skips|monster munch|frazzles|space raiders|mccoy'?s|tyrrells|kettle chips uk|cadbury|galaxy|aero|maltesers|smarties|curly wurly|crunchie|flake|twirl|wispa|double decker|boost|yorkie|lion bar|toffee crisp|walnut whip|terry'?s|thorntons|fox'?s|tunnock|bourbon creams|custard creams|garibaldi|rich tea|malted milk|digestive|nice biscuits|ginger nuts|jaffa|vimto|tizer|dandelion and burdock|shloer|j2o|pimm'?s|carling|fosters|strongbow|thatchers|kopparberg|magners|gordon'?s|pimms|gaviscon|nurofen|calpol|lemsip|strepsils|sudocrem|savlon|germolene|andrex|cushelle|plenty|comfort|lenor|bold|ariel|daz|surf|cillit bang|harpic|mr muscle|pledge|zoflora|marigold|felix|whiskas|bakers|wainwrights|lily'?s kitchen|cow\s*&\s*gate|aptamil|ell[ae]'?s kitchen|hipp organic|organix)\b/i;

// Ordered UK -> US/Canada spelling & terminology localization rules
const UK_TO_US_REPLACEMENTS = [
  [/\bcourgettes\b/gi, "Zucchini"],
  [/\bcourgette\b/gi, "Zucchini"],
  [/\baubergines\b/gi, "Eggplant"],
  [/\baubergine\b/gi, "Eggplant"],
  [/\bspring onions\b/gi, "Green Onions"],
  [/\bspring onion\b/gi, "Green Onion"],
  [/\bmange ?tout\b/gi, "Snow Peas"],
  [/\bswedes?\b/gi, "Rutabaga"],
  [/\bbeetroots?\b/gi, "Beets"],
  [/\bbroad beans\b/gi, "Fava Beans"],
  [/\brunner beans\b/gi, "Green Beans"],
  [/\bsweetcorn\b/gi, "Sweet Corn"],
  [/\brocket\b/gi, "Arugula"],
  [/\byoghurts\b/gi, "Yogurts"],
  [/\byoghurt\b/gi, "Yogurt"],
  [/\bhoumous\b/gi, "Hummus"],
  [/\bchillies\b/gi, "Chilies"],
  [/\bchilli\b/gi, "Chili"],
  [/\bflavour(ed|s|ing)?\b/gi, "Flavor$1"],
  [/\bcolour(ed|s|ing)?\b/gi, "Color$1"],
  [/\bfibre\b/gi, "Fiber"],
  [/\baluminium\b/gi, "Aluminum"],
  [/\bsavoury\b/gi, "Savory"],
  [/\bdoughnuts?\b/gi, "Donuts"],
  [/\bliquorice\b/gi, "Licorice"],
  [/\bcamomile\b/gi, "Chamomile"],
  [/\bsoya\b/gi, "Soy"],
  [/\btinned\b/gi, "Canned"],
  [/\bminced beef\b/gi, "Ground Beef"],
  [/\bbeef mince\b/gi, "Ground Beef"],
  [/\bminced pork\b/gi, "Ground Pork"],
  [/\bpork mince\b/gi, "Ground Pork"],
  [/\bminced turkey\b/gi, "Ground Turkey"],
  [/\bturkey mince\b/gi, "Ground Turkey"],
  [/\bminced chicken\b/gi, "Ground Chicken"],
  [/\bchicken mince\b/gi, "Ground Chicken"],
  [/\bminced lamb\b/gi, "Ground Lamb"],
  [/\blamb mince\b/gi, "Ground Lamb"],
  [/\bprawns?\b/gi, "Shrimp"],
  [/\bdouble cream\b/gi, "Heavy Cream"],
  [/\bsingle cream\b/gi, "Light Cream"],
  [/\bicing sugar\b/gi, "Powdered Sugar"],
  [/\bcaster sugar\b/gi, "Superfine Sugar"],
  [/\bcornflour\b/gi, "Cornstarch"],
  [/\bplain flour\b/gi, "All-Purpose Flour"],
  [/\bself[- ]raising flour\b/gi, "Self-Rising Flour"],
  [/\bwholemeal\b/gi, "Whole Wheat"],
  [/\bbicarbonate of soda\b/gi, "Baking Soda"],
  [/\btomato puree\b/gi, "Tomato Paste"],
  [/\bdesiccated coconut\b/gi, "Shredded Coconut"],
  [/\bsultanas\b/gi, "Golden Raisins"],
  [/\bcrisps\b/gi, "Potato Chips"],
  [/\bnappies\b/gi, "Diapers"],
  [/\bnappy\b/gi, "Diaper"],
  [/\bwashing[- ]up liquid\b/gi, "Dish Soap"],
  [/\bwashing powder\b/gi, "Laundry Detergent"],
  [/\btoilet rolls?\b/gi, "Toilet Paper"],
  [/\bkitchen rolls?\b/gi, "Paper Towels"],
  [/\bbin bags?\b/gi, "Trash Bags"],
  [/\brefuse sacks?\b/gi, "Trash Bags"],
  [/\bcling ?film\b/gi, "Plastic Wrap"],
  [/\bbaking paper\b/gi, "Parchment Paper"],
  [/\bgreaseproof paper\b/gi, "Parchment Paper"],
  [/\bparacetamol\b/gi, "Acetaminophen"],
  [/\bplasters\b/gi, "Band-Aids"],
  [/\bcotton buds\b/gi, "Cotton Swabs"],
  [/\bsuncream\b/gi, "Sunscreen"],
  [/\bsanitiser\b/gi, "Sanitizer"],
  [/\bmoisturiser\b/gi, "Moisturizer"],
];

function localizeUkNameToUs(name, category) {
  let out = name;
  for (const [rx, rep] of UK_TO_US_REPLACEMENTS) {
    out = out.replace(rx, rep);
  }
  if (category === "Produce") {
    out = out.replace(/\bcoriander\b/gi, "Cilantro");
  }
  if (category === "Frozen") {
    out = out.replace(/\bchips\b/gi, "French Fries");
  }
  return toTitleCase(out.replace(/\s+/g, " ").trim());
}

const ALCOHOL_RE =
  /\b(?:(?<!ginger\s|root\s)beer|lager|(?<!ginger\s)ale|stout|ipa|pilsner|cider|perry|wine|prosecco|champagne|cava|ros[eé]|merlot|cabernet|sauvignon|pinot|chardonnay|shiraz|malbec|riesling|vodka|gin|rum|whisky|whiskey|scotch|brandy|cognac|liqueur|sherry|port|vermouth|tequila|mezcal|bourbon|baileys|aperol|campari|amaretto|cointreau|sambuca|schnapps|shandy|hard seltzer|alcopop|spirits?)\b/i;

const NON_ALCOHOLIC_RE = /\b(?:non[- ]alcoholic|ginger (?:beer|ale)|root beer|vinegar)\b/i;

const SUSPICIOUS_UNITS = {
  Produce: new Set(["bottle", "spray", "tube", "roll", "tin", "can", "jar"]),
  Drinks: new Set(["loaf", "bunch", "wedge", "pair", "roll"]),
  "Beer, Wine & Spirits": new Set(["loaf", "bunch", "wedge", "pair", "roll", "punnet"]),
  Bakery: new Set(["bottle", "spray", "tube"]),
  Meat: new Set(["bottle", "spray", "loaf", "bunch", "roll"]),
  Frozen: new Set(["bottle", "spray", "bunch"]),
  Household: new Set(["loaf", "bunch", "wedge", "punnet"]),
};

async function main() {
  const refresh = process.argv.includes("--refresh-cache");

  // 1. Load Open Food Facts taxonomy for clean US/UK synonyms
  const offBuf = await fetchWithCache(OFF_CATEGORIES_URL, "off-categories-full.json", refresh);
  const offData = JSON.parse(offBuf.toString("utf8"));
  const offSynsByName = new Map();
  for (const [k, v] of Object.entries(offData)) {
    if (!k.startsWith("en:") || !v?.name?.en) continue;
    const key = String(v.name.en).trim().toLowerCase();
    const syns = Array.isArray(v.synonyms?.en) ? v.synonyms.en : [];
    if (!offSynsByName.has(key)) offSynsByName.set(key, syns);
  }

  // 2. Load USDA Foundation Foods + SR Legacy
  const foundationZip = await fetchWithCache(USDA_FOUNDATION_URL, "usda-foundation-2024.zip", refresh);
  const srLegacyZip = await fetchWithCache(USDA_SR_LEGACY_URL, "usda-sr-legacy-2021.zip", refresh);
  const foundationJson = extractZipJson(foundationZip);
  const srLegacyJson = extractZipJson(srLegacyZip);
  const usdaFoods = [
    ...(foundationJson.FoundationFoods || []),
    ...(srLegacyJson.SRLegacyFoods || []),
  ];
  console.log(`Loaded ${usdaFoods.length.toLocaleString("en-US")} USDA FoodData Central records.`);

  const items = [];
  const seenNames = new Set();
  const claimedSynonyms = new Set();

  function addItem(name, category, unit, rawSynonyms = []) {
    const cleanName = name.trim();
    const lower = cleanName.toLowerCase();
    if (!cleanName || cleanName.length > 48) return false;
    if (!CATEGORIES.has(category) || !UNITS.has(unit)) return false;
    if (seenNames.has(lower)) return false;

    const candidateSyns = [
      ...rawSynonyms,
      ...(offSynsByName.get(lower) || []).slice(0, 3),
    ];

    const safeSyns = [];
    for (const raw of candidateSyns) {
      const s = String(raw).trim().toLowerCase().replace(/\s+/g, " ");
      if (!s || s.length < 3 || s.length > 48 || s === lower) continue;
      if (/[0-9]|--|[()[\]/\\,;:!?*]/.test(s)) continue;
      if (!s.includes(" ") && GENERIC_SYNONYM_BLOCKLIST.has(s)) continue;
      if (claimedSynonyms.has(s)) continue;
      claimedSynonyms.add(s);
      safeSyns.push(s);
    }

    if (safeSyns.length === 0) {
      const fallback = singularPluralFallback(cleanName);
      if (
        fallback !== lower &&
        fallback.length >= 3 &&
        fallback.length <= 48 &&
        (fallback.includes(" ") || !GENERIC_SYNONYM_BLOCKLIST.has(fallback)) &&
        !claimedSynonyms.has(fallback)
      ) {
        claimedSynonyms.add(fallback);
        safeSyns.push(fallback);
      }
    }

    seenNames.add(lower);
    items.push({ name: cleanName, category, unit, synonyms: safeSyns });
    return true;
  }

  // First: add curated US & Canada flagship staples (highest priority)
  for (const [name, category, unit, syns] of CURATED_US_CA) {
    addItem(name, category, unit, syns);
  }
  const curatedCount = items.length;

  // Second: enrich with clean USDA FoodData Central staples
  let usdaAdded = 0;
  for (const food of usdaFoods) {
    const cleaned = cleanUsdaDescription(
      food.description,
      food.foodCategory?.description || ""
    );
    if (!cleaned) continue;
    const unit = inferUnit(cleaned.name, cleaned.category);
    if (addItem(cleaned.name, cleaned.category, unit)) {
      usdaAdded++;
    }
  }

  // Third: localize shared long-tail grocery staples from seed/grocery_catalog_uk.json
  // (excluding UK-only brands/retailers, converting UK terms to US/CA, fixing units,
  // and routing alcohol items into Beer, Wine & Spirits)
  let localizedAdded = 0;
  if (fs.existsSync(UK_SEED_PATH)) {
    const ukItems = JSON.parse(fs.readFileSync(UK_SEED_PATH, "utf8"));
    for (const uk of ukItems) {
      if (!uk?.name || typeof uk.name !== "string") continue;
      if (UK_ONLY_BRAND_RE.test(uk.name)) continue;

      let category = uk.category;
      if (!CATEGORIES.has(category)) continue;

      const localizedName = localizeUkNameToUs(uk.name, category);
      if (
        category === "Drinks" &&
        !NON_ALCOHOLIC_RE.test(localizedName) &&
        ALCOHOL_RE.test(localizedName)
      ) {
        category = "Beer, Wine & Spirits";
      }

      let unit = uk.unit;
      if (
        !UNITS.has(unit) ||
        (SUSPICIOUS_UNITS[category] && SUSPICIOUS_UNITS[category].has(unit))
      ) {
        unit = inferUnit(localizedName, category);
      }
      // US uses "can" more commonly than "tin"
      if (unit === "tin") unit = "can";

      const rawSyns = Array.isArray(uk.synonyms)
        ? uk.synonyms
            .filter((s) => typeof s === "string" && !UK_ONLY_BRAND_RE.test(s))
            .map((s) => localizeUkNameToUs(s, category).toLowerCase())
        : [];
      // Preserve original UK spelling as a helpful synonym if different (e.g. courgette -> Zucchini)
      if (uk.name.toLowerCase() !== localizedName.toLowerCase()) {
        rawSyns.push(uk.name.toLowerCase());
      }

      if (addItem(localizedName, category, unit, rawSyns)) {
        localizedAdded++;
      }
    }
  }

  // Deterministic sort by (category, name)
  items.sort((a, b) => {
    const c = a.category.localeCompare(b.category);
    if (c !== 0) return c;
    return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
  });

  fs.writeFileSync(OUT_PATH, `${JSON.stringify(items, null, 2)}\n`, "utf8");

  // Print summary
  const byCategory = {};
  for (const it of items) {
    byCategory[it.category] = (byCategory[it.category] || 0) + 1;
  }

  console.log(`\nWrote ${items.length.toLocaleString("en-US")} items to ${OUT_PATH}`);
  console.log(`  Curated US/CA flagship items:    ${curatedCount}`);
  console.log(`  USDA FoodData Central additions: ${usdaAdded}`);
  console.log(`  US/CA-localized long-tail items: ${localizedAdded}`);
  console.log(`  Category breakdown:`, byCategory);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
