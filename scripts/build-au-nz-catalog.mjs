#!/usr/bin/env node
/**
 * Builds seed/grocery_catalog_au_nz.json (combined Australia & New Zealand catalog)
 * from 100% free, legal public sources:
 *   1. Curated AU & NZ flagship supermarket items (all 13 aisles)
 *   2. USDA FoodData Central — Foundation Foods + SR Legacy (Public Domain / CC0)
 *   3. Open Food Facts Categories Taxonomy (categories.full.json, ODbL)
 *   4. AU/NZ-localized shared long-tail grocery staples
 *
 * Output strictly conforms to Listi's 13-category, 27-unit schema with 0 blocking errors.
 *
 * Usage:
 *   node scripts/build-au-nz-catalog.mjs
 *   node scripts/build-au-nz-catalog.mjs --refresh-cache
 */
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const CACHE_DIR = path.resolve(process.cwd(), ".wrangler/tmp/open-data-cache");
const UK_SEED_PATH = path.resolve(process.cwd(), "seed/grocery_catalog_uk.json");
const OUT_PATH = path.resolve(process.cwd(), "seed/grocery_catalog_au_nz.json");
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

// Curated Australia & New Zealand flagship staples across all 13 aisles
const CURATED_AU_NZ = [
  // Produce
  ["Red Capsicum", "Produce", "pcs", ["red capsicums", "red bell pepper"]],
  ["Green Capsicum", "Produce", "pcs", ["green capsicums", "green bell pepper"]],
  ["Yellow Capsicum", "Produce", "pcs", ["yellow capsicums", "yellow bell pepper"]],
  ["Zucchini", "Produce", "pcs", ["zucchinis", "courgette", "courgettes"]],
  ["Eggplant", "Produce", "pcs", ["eggplants", "aubergine", "aubergines"]],
  ["Rockmelon", "Produce", "pcs", ["cantaloupe", "cantaloupe melon"]],
  ["Honeydew Melon", "Produce", "pcs", ["honeydew"]],
  ["Watermelon", "Produce", "pcs", ["seedless watermelon"]],
  ["Kiwifruit", "Produce", "pcs", ["kiwi fruit", "gold kiwifruit", "zespri"]],
  ["Feijoas", "Produce", "pcs", ["feijoa"]],
  ["Kumara", "Produce", "kg", ["sweet potato", "sweet potatoes", "red kumara", "gold kumara"]],
  ["Silverbeet", "Produce", "bunch", ["swiss chard", "english spinach"]],
  ["Snow Peas", "Produce", "bag", ["mangetout"]],
  ["Sugar Snap Peas", "Produce", "bag", ["snap peas"]],
  ["Spring Onions", "Produce", "bunch", ["shallots", "scallions", "green onions"]],
  ["Coriander", "Produce", "bunch", ["fresh coriander", "cilantro"]],
  ["Rocket", "Produce", "bag", ["baby rocket", "arugula"]],
  ["Baby Spinach", "Produce", "bag", ["fresh spinach", "spinach leaves"]],
  ["Cos Lettuce", "Produce", "pcs", ["baby cos", "romaine lettuce"]],
  ["Iceberg Lettuce", "Produce", "pcs", ["iceberg"]],
  ["Hass Avocados", "Produce", "pcs", ["avocado", "avocados", "avo"]],
  ["Shepard Avocados", "Produce", "pcs", ["shepard avo"]],
  ["Cavendish Bananas", "Produce", "bunch", ["bananas", "banana", "lady finger bananas"]],
  ["Pink Lady Apples", "Produce", "bag", ["pink lady apple"]],
  ["Royal Gala Apples", "Produce", "bag", ["gala apples"]],
  ["Granny Smith Apples", "Produce", "bag", ["green apples"]],
  ["Jazz Apples", "Produce", "bag", ["jazz apple"]],
  ["Imperial Mandarins", "Produce", "bag", ["mandarins", "mandarin"]],
  ["Navel Oranges", "Produce", "bag", ["oranges", "valencia oranges"]],
  ["Lemons", "Produce", "pcs", ["lemon", "meyer lemons"]],
  ["Limes", "Produce", "pcs", ["lime", "tahitian limes"]],
  ["Kensington Pride Mangoes", "Produce", "pcs", ["mangoes", "mango", "calypso mango"]],
  ["Passionfruit", "Produce", "pcs", ["passion fruit"]],
  ["Strawberries", "Produce", "punnet", ["strawberry"]],
  ["Blueberries", "Produce", "punnet", ["blueberry"]],
  ["Raspberries", "Produce", "punnet", ["raspberry"]],
  ["Blackberries", "Produce", "punnet", ["blackberry"]],
  ["Cherries", "Produce", "punnet", ["sweet cherries"]],
  ["Seedless Grapes", "Produce", "bag", ["green grapes", "red grapes"]],
  ["Truss Tomatoes", "Produce", "kg", ["vine tomatoes", "roma tomatoes"]],
  ["Cherry Tomatoes", "Produce", "punnet", ["grape tomatoes"]],
  ["Lebanese Cucumbers", "Produce", "pcs", ["continental cucumber", "cucumber", "cucumbers"]],
  ["Kent Pumpkin", "Produce", "wedge", ["jap pumpkin", "butternut pumpkin", "pumpkin"]],
  ["Brushed Potatoes", "Produce", "bag", ["washed potatoes", "chat potatoes", "kipfler potatoes", "agria potatoes"]],
  ["Brown Onions", "Produce", "bag", ["brown onion", "yellow onions"]],
  ["Red Onions", "Produce", "pcs", ["red onion", "spanish onion"]],
  ["Garlic", "Produce", "pcs", ["fresh garlic", "australian garlic"]],
  ["Ginger", "Produce", "pcs", ["fresh ginger", "ginger root"]],
  ["Broccoli", "Produce", "pcs", ["broccolini", "broccoli head"]],
  ["Cauliflower", "Produce", "pcs", ["cauliflower head"]],
  ["Carrots", "Produce", "bag", ["carrot", "dutch carrots"]],
  ["Celery", "Produce", "bunch", ["celery bunch"]],
  ["Cup Mushrooms", "Produce", "punnet", ["button mushrooms", "swiss brown mushrooms", "flat mushrooms"]],
  ["Bok Choy", "Produce", "bunch", ["pak choi", "choy sum"]],
  ["Green Beans", "Produce", "bag", ["french beans"]],
  ["Sweet Corn", "Produce", "pcs", ["corn on the cob", "sweetcorn"]],
  ["Beetroot", "Produce", "bunch", ["fresh beetroot", "beets"]],
  ["Asparagus", "Produce", "bunch", ["fresh asparagus"]],
  ["Fresh Basil", "Produce", "bunch", ["sweet basil"]],
  ["Flat Leaf Parsley", "Produce", "bunch", ["continental parsley", "parsley"]],
  ["Fresh Mint", "Produce", "bunch", ["mint leaves"]],
  ["Fresh Rosemary", "Produce", "bunch", ["rosemary"]],
  ["Fresh Thyme", "Produce", "bunch", ["thyme"]],
  ["Chives", "Produce", "bunch", ["fresh chives"]],

  // Dairy
  ["Full Cream Milk", "Dairy", "bottle", ["whole milk", "blue top milk", "dairy farmers milk", "anchor milk"]],
  ["Lite Milk", "Dairy", "bottle", ["skim milk", "trim milk", "light blue milk"]],
  ["Lactose Free Milk", "Dairy", "carton", ["zest milk", "liddells milk"]],
  ["A2 Milk", "Dairy", "bottle", ["a2 full cream milk"]],
  ["Oat Milk", "Dairy", "carton", ["oatly", "vitasoy oat milk", "otis oat milk"]],
  ["Almond Milk", "Dairy", "carton", ["almond breeze", "sanitarium so good"]],
  ["Soy Milk", "Dairy", "carton", ["bonsoy", "vitasoy"]],
  ["Thickened Cream", "Dairy", "bottle", ["whipping cream", "pure cream", "double cream"]],
  ["Sour Cream", "Dairy", "tub", ["light sour cream"]],
  ["Greek Yoghurt", "Dairy", "tub", ["chobani", "jalna yoghurt", "gippsland yoghurt", "greek yogurt"]],
  ["Natural Yoghurt", "Dairy", "tub", ["plain yoghurt", "plain yogurt"]],
  ["Tasty Cheese", "Dairy", "block", ["coon cheese", "cheer cheese", "bega tasty", "mainland tasty"]],
  ["Colby Cheese", "Dairy", "block", ["mainland colby"]],
  ["Edam Cheese", "Dairy", "block", ["mainland edam"]],
  ["Vintage Cheddar", "Dairy", "block", ["mersey valley", "mainland vintage"]],
  ["Mozzarella", "Dairy", "pack", ["shredded mozzarella", "bocconcini"]],
  ["Haloumi", "Dairy", "pack", ["halloumi", "lemnos haloumi"]],
  ["Fetta Cheese", "Dairy", "tub", ["danish fetta", "greek feta", "feta cheese"]],
  ["Parmesan Cheese", "Dairy", "wedge", ["parmigiano", "grated parmesan"]],
  ["Cream Cheese", "Dairy", "block", ["philadelphia cream cheese", "philly"]],
  ["Cottage Cheese", "Dairy", "tub", ["bulla cottage cheese"]],
  ["Ricotta", "Dairy", "tub", ["fresh ricotta"]],
  ["Brie", "Dairy", "wedge", ["camembert", "king island brie"]],
  ["Salted Butter", "Dairy", "block", ["western star butter", "westgold butter", "mainland butter"]],
  ["Unsalted Butter", "Dairy", "block", ["baking butter"]],
  ["Margarine", "Dairy", "tub", ["nuttelex", "flora margarine", "meadowlea"]],
  ["Free Range Eggs", "Dairy", "box", ["dozen eggs", "eggs"]],
  ["Hommus", "Dairy", "tub", ["hummus", "yumi's hommus", "obela hommus"]],
  ["Tzatziki Dip", "Dairy", "tub", ["tzatziki"]],
  ["Guacamole", "Dairy", "tub", ["avocado dip"]],
  ["Tofu", "Dairy", "pack", ["firm tofu", "silken tofu"]],
  ["Custard", "Dairy", "carton", ["pauls custard", "vanilla custard"]],

  // Bakery
  ["White Sandwich Bread", "Bakery", "loaf", ["tip top bread", "helga's bread", "vogel's bread", "white bread"]],
  ["Wholemeal Bread", "Bakery", "loaf", ["whole wheat bread", "multigrain bread", "burgen bread"]],
  ["Sourdough Loaf", "Bakery", "loaf", ["sourdough bread", "sourdough"]],
  ["Raisin Toast", "Bakery", "loaf", ["fruit toast", "cinnamon raisin bread"]],
  ["Turkish Bread", "Bakery", "loaf", ["turkish pide"]],
  ["Bread Rolls", "Bakery", "pack", ["burger buns", "hot dog rolls", "brioche buns"]],
  ["Crumpets", "Bakery", "pack", ["golden crumpets"]],
  ["English Muffins", "Bakery", "pack", ["tip top muffins"]],
  ["Bagels", "Bakery", "pack", ["abe's bagels", "plain bagels"]],
  ["Wraps", "Bakery", "pack", ["mission wraps", "mountain bread", "tortillas"]],
  ["Pita Bread", "Bakery", "pack", ["lebanese bread", "souvlaki bread"]],
  ["Naan Bread", "Bakery", "pack", ["garlic naan"]],
  ["Croissants", "Bakery", "pack", ["butter croissants"]],
  ["Lamingtons", "Bakery", "pack", ["lamington"]],
  ["Pavlova Base", "Bakery", "box", ["pavlova"]],
  ["Hot Cross Buns", "Bakery", "pack", ["fruit buns"]],
  ["Meat Pies", "Bakery", "pack", ["four'n twenty pies", "mrs mac's", "beef pies"]],
  ["Sausage Rolls", "Bakery", "pack", ["beef sausage rolls"]],
  ["Panko Breadcrumbs", "Bakery", "pack", ["breadcrumbs"]],
  ["Pizza Bases", "Bakery", "pack", ["pizza dough"]],

  // Meat
  ["Beef Mince", "Meat", "kg", ["premium beef mince", "ground beef"]],
  ["Pork Mince", "Meat", "kg", ["ground pork"]],
  ["Lamb Mince", "Meat", "kg", ["ground lamb"]],
  ["Chicken Mince", "Meat", "kg", ["ground chicken"]],
  ["Chicken Breast Fillets", "Meat", "kg", ["chicken breasts"]],
  ["Chicken Thigh Fillets", "Meat", "kg", ["chicken thighs"]],
  ["Chicken Drumsticks", "Meat", "kg", ["chicken legs"]],
  ["Chicken Wings", "Meat", "kg", ["chicken nibbles"]],
  ["Roast Chicken", "Meat", "pcs", ["hot chook", "rotisserie chicken", "bbq chicken"]],
  ["Scotch Fillet Steak", "Meat", "kg", ["ribeye steak"]],
  ["Porterhouse Steak", "Meat", "kg", ["sirloin steak"]],
  ["Rump Steak", "Meat", "kg", ["beef rump"]],
  ["Eye Fillet", "Meat", "kg", ["beef tenderloin"]],
  ["Lamb Cutlets", "Meat", "kg", ["lamb chops", "lamb loin chops"]],
  ["Leg of Lamb", "Meat", "kg", ["lamb roast"]],
  ["Pork Belly", "Meat", "kg", ["pork chops", "pork loin"]],
  ["Kangaroo Steaks", "Meat", "pack", ["roo mince", "kangaroo fillets"]],
  ["Beef Sausages", "Meat", "pack", ["snags", "bbq sausages", "thin beef sausages"]],
  ["Pork Sausages", "Meat", "pack", ["chipolatas"]],
  ["Middle Bacon", "Meat", "pack", ["short cut bacon", "streaky bacon", "bacon"]],
  ["Leg Ham", "Meat", "pack", ["shaved ham", "champagne ham"]],
  ["Salami", "Meat", "pack", ["hungarian salami", "sopressa"]],
  ["Kransky", "Meat", "pack", ["cheese kransky", "chorizo"]],
  ["Atlantic Salmon Fillets", "Meat", "pack", ["tassal salmon", "salmon"]],
  ["Smoked Salmon", "Meat", "pack", ["hot smoked salmon"]],
  ["Barramundi Fillets", "Meat", "pack", ["barramundi"]],
  ["Snapper Fillets", "Meat", "pack", ["nz snapper", "flathead fillets"]],
  ["Green Prawns", "Meat", "kg", ["cooked prawns", "tiger prawns", "king prawns", "shrimp"]],
  ["Green Lipped Mussels", "Meat", "kg", ["mussels", "scallops"]],

  // Pantry
  ["Vegemite", "Pantry", "jar", ["yeast extract"]],
  ["Marmite NZ", "Pantry", "jar", ["sanitarium marmite"]],
  ["Promite", "Pantry", "jar", ["promite spread"]],
  ["Peanut Butter", "Pantry", "jar", ["bega peanut butter", "pic's peanut butter", "mayver's", "fix & fogg"]],
  ["Manuka Honey", "Pantry", "jar", ["capilano honey", "honey"]],
  ["Golden Syrup", "Pantry", "bottle", ["csr golden syrup"]],
  ["Maple Syrup", "Pantry", "bottle", ["pure maple syrup"]],
  ["Strawberry Jam", "Pantry", "jar", ["cottee's jam", "bonne maman", "raspberry jam"]],
  ["Nutella", "Pantry", "jar", ["hazelnut spread"]],
  ["Plain Flour", "Pantry", "bag", ["all-purpose flour", "white wings flour"]],
  ["Self-Raising Flour", "Pantry", "bag", ["sr flour"]],
  ["Cornflour", "Pantry", "box", ["cornstarch"]],
  ["Baking Powder", "Pantry", "tin", ["edmonds baking powder"]],
  ["Bi-Carb Soda", "Pantry", "box", ["baking soda", "bicarbonate of soda"]],
  ["Caster Sugar", "Pantry", "bag", ["csr caster sugar"]],
  ["Raw Sugar", "Pantry", "bag", ["brown sugar", "white sugar"]],
  ["Icing Sugar", "Pantry", "bag", ["powdered sugar"]],
  ["Extra Virgin Olive Oil", "Pantry", "bottle", ["cobram estate", "olive oil"]],
  ["Canola Oil", "Pantry", "bottle", ["vegetable oil", "sunflower oil"]],
  ["Sesame Oil", "Pantry", "bottle", ["toasted sesame oil"]],
  ["Coconut Oil", "Pantry", "jar", ["virgin coconut oil"]],
  ["Balsamic Vinegar", "Pantry", "bottle", ["apple cider vinegar", "white vinegar"]],
  ["Tomato Sauce", "Pantry", "bottle", ["masterfoods tomato sauce", "wattie's tomato sauce", "ketchup"]],
  ["BBQ Sauce", "Pantry", "bottle", ["masterfoods bbq sauce"]],
  ["Sweet Chilli Sauce", "Pantry", "bottle", ["ayam sweet chilli"]],
  ["Soy Sauce", "Pantry", "bottle", ["kikkoman", "tamari"]],
  ["Oyster Sauce", "Pantry", "bottle", ["lee kum kee"]],
  ["Fish Sauce", "Pantry", "bottle", ["squid fish sauce"]],
  ["Mayonnaise", "Pantry", "jar", ["kewpie mayo", "hellmann's", "best foods mayo", "s&w whole egg mayo"]],
  ["Dijon Mustard", "Pantry", "jar", ["seeded mustard", "american mustard"]],
  ["Worcestershire Sauce", "Pantry", "bottle", ["lea & perrins"]],
  ["Sriracha", "Pantry", "bottle", ["hot sauce", "tabasco"]],
  ["Passata", "Pantry", "bottle", ["mutti passata", "tomato passata"]],
  ["Diced Tomatoes", "Pantry", "can", ["canned tomatoes", "crushed tomatoes"]],
  ["Tomato Paste", "Pantry", "tub", ["leggo's tomato paste"]],
  ["Pasta Sauce", "Pantry", "jar", ["dolmio", "leggo's pasta sauce", "bolognese sauce"]],
  ["Basil Pesto", "Pantry", "jar", ["pesto"]],
  ["Canned Beetroot", "Pantry", "can", ["golden circle beetroot", "sliced beetroot"]],
  ["Baked Beans", "Pantry", "can", ["heinz baked beans", "wattie's baked beans"]],
  ["Canned Spaghetti", "Pantry", "can", ["heinz spaghetti"]],
  ["Canned Chickpeas", "Pantry", "can", ["chickpeas", "black beans", "red kidney beans"]],
  ["Canned Corn", "Pantry", "can", ["edgell corn", "corn kernels"]],
  ["Canned Tuna", "Pantry", "can", ["sirena tuna", "john west tuna", "greenseas tuna"]],
  ["Coconut Milk", "Pantry", "can", ["ayam coconut milk", "coconut cream"]],
  ["Chicken Stock", "Pantry", "carton", ["campbell's real stock", "massel stock"]],
  ["Beef Stock", "Pantry", "carton", ["vegetable stock"]],
  ["Spaghetti", "Pantry", "pack", ["san remo pasta", "barilla spaghetti"]],
  ["Penne", "Pantry", "pack", ["fusilli", "macaroni"]],
  ["Instant Noodles", "Pantry", "multipack", ["maggi 2 minute noodles", "indomie mi goreng"]],
  ["Jasmine Rice", "Pantry", "bag", ["sunrice jasmine", "basmati rice", "long grain rice"]],
  ["Quinoa", "Pantry", "bag", ["couscous", "red lentils"]],
  ["Sea Salt", "Pantry", "jar", ["saxa salt", "maldon salt"]],
  ["Black Peppercorns", "Pantry", "jar", ["cracked pepper"]],
  ["Chicken Salt", "Pantry", "jar", ["mitani chicken salt"]],
  ["Curry Paste", "Pantry", "jar", ["green curry paste", "red curry paste", "butter chicken sauce"]],
  ["Taco Kit", "Pantry", "box", ["old el paso", "taco shells", "taco seasoning"]],
  ["Salsa", "Pantry", "jar", ["doritos salsa", "chunky salsa"]],
  ["Sweetened Condensed Milk", "Pantry", "can", ["nestle condensed milk"]],
  ["Pavlova Magic", "Pantry", "pack", ["vanilla essence", "chocolate chips"]],

  // Breakfast
  ["Weet-Bix", "Breakfast", "box", ["weetbix", "sanitarium weet-bix"]],
  ["Rolled Oats", "Breakfast", "bag", ["uncle tobys oats", "quick oats", "harraways oats"]],
  ["Corn Flakes", "Breakfast", "box", ["kellogg's corn flakes"]],
  ["Nutri-Grain", "Breakfast", "box", ["nutrigrain"]],
  ["Sultana Bran", "Breakfast", "box", ["all-bran", "just right"]],
  ["Coco Pops", "Breakfast", "box", ["rice bubbles"]],
  ["Muesli", "Breakfast", "bag", ["carman's muesli", "toasted muesli", "granola"]],
  ["Up & Go", "Breakfast", "multipack", ["liquid breakfast"]],
  ["Milo", "Breakfast", "tin", ["nestle milo"]],
  ["Instant Coffee", "Breakfast", "jar", ["moccona", "nescafe blend 43", "robert harris"]],
  ["Ground Coffee", "Breakfast", "bag", ["vittoria coffee", "campos", "allpress"]],
  ["Coffee Capsules", "Breakfast", "box", ["nespresso pods", "l'or pods"]],
  ["English Breakfast Tea", "Breakfast", "box", ["dilmah tea", "bushells tea", "bell tea", "twinings"]],
  ["Green Tea", "Breakfast", "box", ["peppermint tea", "chamomile tea", "chai latte"]],

  // Snacks
  ["Tim Tams", "Snacks", "pack", ["arnott's tim tam", "tim tam"]],
  ["Arnott's Shapes", "Snacks", "box", ["bbq shapes", "pizza shapes", "chicken crimpy"]],
  ["Sao Biscuits", "Snacks", "pack", ["jatz", "savoy crackers", "vita-weat", "salada"]],
  ["Scotch Finger Biscuits", "Snacks", "pack", ["mint slice", "monte carlo", "kingston biscuits", "iced vovo"]],
  ["Anzac Biscuits", "Snacks", "pack", ["anzac bikkies"]],
  ["Potato Chips", "Snacks", "bag", ["smith's chips", "red rock deli", "kettle chips", "bluebird chips", "thins"]],
  ["Twisties", "Snacks", "bag", ["cheese twisties", "chicken twisties"]],
  ["Burger Rings", "Snacks", "bag", ["cheezels", "cc's", "grain waves"]],
  ["Doritos", "Snacks", "bag", ["corn chips", "tortilla chips"]],
  ["Pringles", "Snacks", "tube", ["pringles chips"]],
  ["Popcorn", "Snacks", "bag", ["cobs popcorn", "microwave popcorn"]],
  ["Pretzels", "Snacks", "bag", ["parker's pretzels"]],
  ["Whittaker's Chocolate", "Snacks", "block", ["peanut slab", "creamy milk chocolate"]],
  ["Caramilk", "Snacks", "block", ["dairy milk block", "marvellous creations"]],
  ["Cherry Ripe", "Snacks", "bar", ["violet crumble", "crunchie bar", "picnic bar", "freddo frog"]],
  ["M&Ms", "Snacks", "bag", ["maltesers", "snickers", "mars bar", "kit kat"]],
  ["Allen's Lollies", "Snacks", "bag", ["snakes alive", "party mix", "pineapple lumps", "jet planes", "lollies"]],
  ["Muesli Bars", "Snacks", "box", ["uncle tobys muesli bars", "carman's bars", "lcm bars"]],
  ["Roasted Almonds", "Snacks", "bag", ["cashews", "peanuts", "macadamias", "trail mix"]],
  ["Rice Cakes", "Snacks", "pack", ["corn thins", "sunrice rice cakes"]],
  ["Beef Jerky", "Snacks", "bag", ["jack link's jerky", "biltong"]],

  // Drinks
  ["Spring Water", "Drinks", "multipack", ["mount franklin", "pump water", "bottled water"]],
  ["Sparkling Water", "Drinks", "bottle", ["san pellegrino", "soda water", "schweppes sparkling"]],
  ["Bundaberg Ginger Beer", "Drinks", "multipack", ["ginger beer", "bundaberg"]],
  ["L&P", "Drinks", "bottle", ["lemon & paeroa"]],
  ["Solo", "Drinks", "multipack", ["lemon squash", "lift"]],
  ["Passiona", "Drinks", "bottle", ["kirks pasito", "creaming soda"]],
  ["Coca-Cola", "Drinks", "multipack", ["coke", "coke no sugar", "diet coke"]],
  ["Pepsi Max", "Drinks", "multipack", ["pepsi"]],
  ["Sprite", "Drinks", "multipack", ["schweppes lemonade", "7up"]],
  ["Fanta", "Drinks", "multipack", ["sunkist"]],
  ["Tonic Water", "Drinks", "bottle", ["dry ginger ale", "schweppes tonic"]],
  ["Orange Juice", "Drinks", "bottle", ["nudie juice", "daily juice", "charlie's juice", "golden circle"]],
  ["Apple Juice", "Drinks", "bottle", ["cranberry juice", "pineapple juice"]],
  ["Cordial", "Drinks", "bottle", ["cottee's cordial", "bickford's cordial"]],
  ["Iced Coffee", "Drinks", "carton", ["farmers union iced coffee", "dare iced coffee", "oak milk"]],
  ["Kombucha", "Drinks", "bottle", ["remedy kombucha"]],
  ["Coconut Water", "Drinks", "carton", ["cocobella"]],
  ["Powerade", "Drinks", "bottle", ["gatorade", "sports drink"]],
  ["V Energy Drink", "Drinks", "can", ["red bull", "mother energy", "monster energy"]],

  // Beer, Wine & Spirits
  ["Carlton Draught", "Beer, Wine & Spirits", "multipack", ["carlton dry", "victoria bitter", "vb", "xxxx gold"]],
  ["Great Northern", "Beer, Wine & Spirits", "multipack", ["hahn superdry", "tooheys new", "pure blonde"]],
  ["Coopers Pale Ale", "Beer, Wine & Spirits", "multipack", ["stone & wood", "balter xpa", "little creatures"]],
  ["Steinlager", "Beer, Wine & Spirits", "multipack", ["speight's", "tui beer", "export gold", "panhead"]],
  ["Craft IPA", "Beer, Wine & Spirits", "multipack", ["pacific ale", "hazy ipa", "pale ale"]],
  ["Asahi Super Dry", "Beer, Wine & Spirits", "multipack", ["corona", "peroni", "heineken"]],
  ["Apple Cider", "Beer, Wine & Spirits", "multipack", ["somersby cider", "5 seeds", "monteith's cider"]],
  ["Hard Seltzer", "Beer, Wine & Spirits", "multipack", ["white claw", "suntory -196", "canadian club dry"]],
  ["Non-Alcoholic Beer", "Beer, Wine & Spirits", "multipack", ["heaps normal", "heineken 0.0"]],
  ["Barossa Shiraz", "Beer, Wine & Spirits", "bottle", ["shiraz", "penfolds", "jacob's creek"]],
  ["Cabernet Sauvignon", "Beer, Wine & Spirits", "bottle", ["cabernet", "red wine"]],
  ["Pinot Noir", "Beer, Wine & Spirits", "bottle", ["central otago pinot noir"]],
  ["Merlot", "Beer, Wine & Spirits", "bottle", ["grenache"]],
  ["Marlborough Sauvignon Blanc", "Beer, Wine & Spirits", "bottle", ["sauvignon blanc", "oyster bay", "villa maria"]],
  ["Chardonnay", "Beer, Wine & Spirits", "bottle", ["white wine"]],
  ["Pinot Grigio", "Beer, Wine & Spirits", "bottle", ["pinot gris", "riesling"]],
  ["Rosé Wine", "Beer, Wine & Spirits", "bottle", ["rose wine"]],
  ["Prosecco", "Beer, Wine & Spirits", "bottle", ["sparkling wine", "champagne"]],
  ["Vodka", "Beer, Wine & Spirits", "bottle", ["absolut", "smirnoff", "grey goose"]],
  ["Gin", "Beer, Wine & Spirits", "bottle", ["four pillars gin", "hendrick's", "bombay sapphire"]],
  ["Bundaberg Rum", "Beer, Wine & Spirits", "bottle", ["dark rum", "white rum", "bacardi"]],
  ["Bourbon", "Beer, Wine & Spirits", "bottle", ["jim beam", "jack daniels", "wild turkey"]],
  ["Scotch Whisky", "Beer, Wine & Spirits", "bottle", ["johnnie walker", "chivas regal"]],
  ["Tequila", "Beer, Wine & Spirits", "bottle", ["jose cuervo", "espolon"]],
  ["Baileys", "Beer, Wine & Spirits", "bottle", ["irish cream", "kahlua", "aperol"]],

  // Frozen
  ["Frozen Peas", "Frozen", "bag", ["birds eye peas", "wattie's peas"]],
  ["Frozen Corn", "Frozen", "bag", ["frozen mixed vegetables", "frozen spinach", "frozen broccoli"]],
  ["Frozen Berries", "Frozen", "bag", ["frozen blueberries", "frozen raspberries", "frozen mango"]],
  ["Frozen Chips", "Frozen", "bag", ["mccain chips", "beer battered chips", "shoestring fries", "sweet potato fries"]],
  ["Hash Browns", "Frozen", "bag", ["potato gems", "tater tots"]],
  ["Frozen Pizza", "Frozen", "box", ["mccain pizza", "dr oetker"]],
  ["Chiko Rolls", "Frozen", "pack", ["dim sims", "spring rolls", "frozen dumplings"]],
  ["Frozen Fish Fillets", "Frozen", "box", ["birds eye oven bake", "fish fingers"]],
  ["Chicken Nuggets", "Frozen", "bag", ["ingham's nuggets", "steggles"]],
  ["Frozen Meat Pies", "Frozen", "box", ["party pies", "frozen sausage rolls"]],
  ["Golden Gaytime", "Frozen", "box", ["paddle pop", "magnum", "weis bars", "calippo"]],
  ["Hokey Pokey Ice Cream", "Frozen", "tub", ["tip top ice cream", "bulla ice cream", "connoisseur", "peters ice cream"]],
  ["Vanilla Ice Cream", "Frozen", "tub", ["chocolate ice cream", "gelato", "sorbet"]],
  ["Puff Pastry Sheets", "Frozen", "pack", ["pampas pastry", "shortcrust pastry"]],
  ["Ice Cubes", "Frozen", "bag", ["party ice"]],

  // Household
  ["Toilet Paper", "Household", "multipack", ["sorbent", "quilton", "kleenex toilet paper", "toilet roll"]],
  ["Paper Towels", "Household", "multipack", ["handee ultra", "viva paper towels", "kitchen roll"]],
  ["Facial Tissues", "Household", "box", ["kleenex tissues", "tissues"]],
  ["Serviettes", "Household", "pack", ["paper napkins"]],
  ["Alfoil", "Household", "roll", ["aluminium foil", "tin foil"]],
  ["Glad Wrap", "Household", "roll", ["cling wrap", "plastic wrap"]],
  ["Baking Paper", "Household", "roll", ["multix baking paper", "parchment paper"]],
  ["Zip Lock Bags", "Household", "box", ["snap lock bags", "freezer bags", "sandwich bags"]],
  ["Bin Liners", "Household", "roll", ["glad kitchen tidy bags", "garbage bags", "rubbish bags"]],
  ["Dishwashing Liquid", "Household", "bottle", ["morning fresh", "earthwise", "palmolive"]],
  ["Dishwasher Tablets", "Household", "pack", ["finish tablets", "fairy platinum"]],
  ["Laundry Detergent", "Household", "bottle", ["omo", "dynamo", "cold power", "persil nz", "earth choice"]],
  ["Fabric Softener", "Household", "bottle", ["cuddly", "fluffy"]],
  ["Stain Remover", "Household", "tub", ["napisan", "sard wonder"]],
  ["Bleach", "Household", "bottle", ["white king bleach"]],
  ["Disinfectant Spray", "Household", "spray", ["glen 20", "pine o cleen", "dettol spray"]],
  ["Surface Wipes", "Household", "pack", ["antibacterial wipes", "chux wipes"]],
  ["Glass Cleaner", "Household", "spray", ["windex"]],
  ["Toilet Cleaner", "Household", "bottle", ["harpic", "duck toilet gel"]],
  ["Kitchen Sponges", "Household", "pack", ["scotch-brite", "scourers"]],
  ["Air Freshener", "Household", "spray", ["air wick", "glade"]],
  ["Insect Spray", "Household", "spray", ["mortein", "raid", "fly spray"]],
  ["Aerogard", "Household", "spray", ["bushman repellent", "mosquito repellent"]],
  ["AA Batteries", "Household", "pack", ["aaa batteries", "duracell", "energizer"]],
  ["Light Bulbs", "Household", "pack", ["led globes"]],

  // Personal Care
  ["Shampoo", "Personal Care", "bottle", ["pantene", "head & shoulders", "tresemme", "sukin"]],
  ["Hair Conditioner", "Personal Care", "bottle", ["conditioner"]],
  ["Body Wash", "Personal Care", "bottle", ["dove body wash", "palmolive body wash", "radox"]],
  ["Bar Soap", "Personal Care", "multipack", ["dove soap", "imperial leather"]],
  ["Hand Wash", "Personal Care", "bottle", ["dettol hand wash", "thankyou hand wash"]],
  ["Hand Sanitiser", "Personal Care", "bottle", ["hand sanitizer"]],
  ["Toothpaste", "Personal Care", "tube", ["colgate", "sensodyne", "oral-b toothpaste"]],
  ["Toothbrush", "Personal Care", "pcs", ["toothbrushes"]],
  ["Dental Floss", "Personal Care", "pack", ["floss picks"]],
  ["Mouthwash", "Personal Care", "bottle", ["listerine"]],
  ["Deodorant", "Personal Care", "spray", ["rexona", "dove deodorant", "lynx", "nivea deodorant"]],
  ["Razors", "Personal Care", "pack", ["gillette", "schick"]],
  ["Shaving Cream", "Personal Care", "can", ["shaving gel"]],
  ["Face Wash", "Personal Care", "bottle", ["cetaphil", "cerave", "qv wash"]],
  ["Moisturiser", "Personal Care", "bottle", ["qv cream", "sorbolene", "aveeno", "nivea"]],
  ["Lucas' Papaw Ointment", "Personal Care", "tube", ["papaw ointment", "lip balm"]],
  ["Sunscreen", "Personal Care", "bottle", ["cancer council sunscreen", "banana boat", "nivea sun"]],
  ["Cotton Buds", "Personal Care", "box", ["cotton tips", "cotton pads"]],
  ["Tampons", "Personal Care", "box", ["libra tampons", "carefree"]],
  ["Sanitary Pads", "Personal Care", "pack", ["libra pads", "u by kotex"]],
  ["Band-Aids", "Personal Care", "box", ["elastoplast", "sticking plasters"]],
  ["Panadol", "Personal Care", "box", ["paracetamol", "herron"]],
  ["Nurofen", "Personal Care", "box", ["ibuprofen", "advil"]],
  ["Antihistamines", "Personal Care", "box", ["telfast", "zyrtec", "claratyne"]],
  ["Cold & Flu Tablets", "Personal Care", "box", ["codral", "lempsip", "strepsils"]],
  ["Multivitamins", "Personal Care", "bottle", ["blackmores", "swisse", "berocca"]],

  // Baby & Pet
  ["Nappies", "Baby & Pet", "box", ["huggies nappies", "rascal + friends", "babylove", "diapers"]],
  ["Nappy Pants", "Baby & Pet", "pack", ["pull-ups"]],
  ["Baby Wipes", "Baby & Pet", "pack", ["huggies wipes", "waterwipes"]],
  ["Nappy Rash Cream", "Baby & Pet", "tub", ["sudocrem", "bepanthen"]],
  ["Baby Formula", "Baby & Pet", "tin", ["aptamil", "s-26", "karicare", "a2 platinum"]],
  ["Baby Food Pouches", "Baby & Pet", "pouch", ["rafferty's garden", "only organic", "farex"]],
  ["Baby Wash", "Baby & Pet", "bottle", ["johnson's baby", "gaia baby"]],
  ["Dry Dog Food", "Baby & Pet", "bag", ["optimum dog food", "pedigree", "supercoat", "black hawk"]],
  ["Wet Dog Food", "Baby & Pet", "can", ["my dog", "natures gift"]],
  ["Dog Treats", "Baby & Pet", "bag", ["schmackos", "dentastix", "greenies"]],
  ["Dry Cat Food", "Baby & Pet", "bag", ["whiskas", "purina one", "dine"]],
  ["Wet Cat Food", "Baby & Pet", "pouch", ["fancy feast", "felix", "dine pouches"]],
  ["Cat Litter", "Baby & Pet", "bag", ["breeders choice", "trouble & trix", "kitty litter"]],
];

const UK_ONLY_BRAND_RE =
  /\b(tesco|sainsbury|asda|morrison|waitrose|marks\s*&\s*spencer|m&s|ocado|co-op|iceland|warburtons|hovis|kingsmill|mr kipling|mcvitie|walkers|branston|bovril|colman'?s|robinsons|ribena|irn[- ]?bru|lucozade|yorkshire tea|pg tips|bisto|oxo|sharwood|patak|ambrosia|muller|yeo valley|cathedral city|dairylea|lurpak|hobnobs|jaffa cakes|twiglets|wotsits|quavers|hula hoops|mini cheddars|skips|monster munch|frazzles|space raiders|mccoy'?s|tyrrells|curly wurly|double decker|yorkie|lion bar|toffee crisp|walnut whip|terry'?s|thorntons|fox'?s|tunnock|bourbon creams|custard creams|garibaldi|rich tea|malted milk|vimto|tizer|dandelion and burdock|shloer|j2o|pimm'?s|carling|thatchers|kopparberg|magners|calpol|lemsip|savlon|germolene|andrex|cushelle|plenty|comfort|lenor|bold|ariel|daz|surf|cillit bang|mr muscle|zoflora|marigold|wainwrights|lily'?s kitchen|cow\s*&\s*gate|ell[ae]'?s kitchen|hipp organic|organix)\b/i;

const TO_AU_NZ_REPLACEMENTS = [
  [/\bbell peppers?\b/gi, "Capsicum"],
  [/\bcourgettes?\b/gi, "Zucchini"],
  [/\baubergines?\b/gi, "Eggplant"],
  [/\bcantaloupe\b/gi, "Rockmelon"],
  [/\bmange ?tout\b/gi, "Snow Peas"],
  [/\bswiss chard\b/gi, "Silverbeet"],
  [/\bcilantro\b/gi, "Coriander"],
  [/\barugula\b/gi, "Rocket"],
  [/\bscallions?\b/gi, "Spring Onions"],
  [/\bshrimp\b/gi, "Prawns"],
  [/\bground beef\b/gi, "Beef Mince"],
  [/\bground pork\b/gi, "Pork Mince"],
  [/\bground lamb\b/gi, "Lamb Mince"],
  [/\bground chicken\b/gi, "Chicken Mince"],
  [/\bground turkey\b/gi, "Turkey Mince"],
  [/\bdiapers?\b/gi, "Nappies"],
  [/\bcrisps\b/gi, "Potato Chips"],
  [/\bcling ?film\b/gi, "Glad Wrap"],
  [/\bwashing[- ]up liquid\b/gi, "Dishwashing Liquid"],
  [/\bkitchen rolls?\b/gi, "Paper Towels"],
  [/\bbin bags?\b/gi, "Bin Liners"],
  [/\brefuse sacks?\b/gi, "Garbage Bags"],
  [/\bacetaminophen\b/gi, "Paracetamol"],
  [/\bplasters\b/gi, "Band-Aids"],
  [/\byogurt\b/gi, "Yoghurt"],
  [/\baluminum\b/gi, "Aluminium"],
  [/\bflavor(ed|s|ing)?\b/gi, "Flavour$1"],
  [/\bcolor(ed|s|ing)?\b/gi, "Colour$1"],
  [/\bchili\b/gi, "Chilli"],
  [/\bsanitizer\b/gi, "Sanitiser"],
  [/\bmoisturizer\b/gi, "Moisturiser"],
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

const USDA_PREFIX_STRIP = new Set([
  "nuts", "seeds", "spices", "alcoholic beverage", "beverages", "candies",
  "snacks", "cereals", "cereals ready-to-eat", "fish", "crustaceans",
  "mollusks", "game meat", "poultry",
]);

const USDA_DROP_QUALIFIERS_RE =
  /^(?:raw|fresh|dried|frozen|canned|all varieties|all types|all commercial varieties|all colors|mixed species|regular|plain|standard|unbleached|bleached|shelled|unshelled|whole|pitted|unpitted)$/i;

const USDA_SKIP_RE =
  /[0-9]|--|[()[\]/\\;:!?*]|\b(fast food|restaurant|mcdonald|burger king|wendy|kfc|taco bell|pizza hut|domino|subway|denny|applebee|olive garden|cracker barrel|chilis|tgi friday|babyfood|infant formula|unprepared|prepared|cooked|boiled|braised|broiled|roasted|grilled|fried|baked|steamed|stewed|microwaved|reheated|separable|trimmed|choice|select|prime|composite|retail cuts|all grades|usda|commodity|commercial|homemade|institutional|school lunch|drained|solids|liquids|with salt|without salt|no salt|reduced sodium|low sodium|regular pack|water pack|oil pack|heavy syrup|light syrup|flesh and skin|flesh only|raw and cooked|enriched|unenriched|fortified|unfortified|dry mix|ready-to-eat|ready-to-serve|frozen concentrate|from concentrate)\b/i;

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

function localizeToAuNz(name) {
  let out = name;
  for (const [rx, rep] of TO_AU_NZ_REPLACEMENTS) {
    out = out.replace(rx, rep);
  }
  return toTitleCase(out.replace(/\s+/g, " ").trim());
}

function cleanUsdaDescription(desc, usdaCat) {
  if (!desc || USDA_SKIP_RE.test(desc)) return null;
  let parts = desc.split(",").map((p) => p.trim()).filter(Boolean);
  if (parts.length === 0 || parts.length > 3) return null;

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

  base = localizeToAuNz(base);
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
  if (ALCOHOL_RE.test(base) && !NON_ALCOHOLIC_RE.test(base)) {
    category = "Beer, Wine & Spirits";
  }

  return { name: base, category };
}

function inferUnit(name, category) {
  const n = name.toLowerCase();
  if (/\b(canned|tinned)\b/.test(n)) return "can";
  if (category === "Produce") {
    if (/\b(berr|cherr|grape|mushroom)\b/.test(n)) return "punnet";
    if (/\b(banana|coriander|parsley|basil|mint|dill|chive|asparagus|celery|kale|silverbeet|radish|beetroot|spring onion)\b/.test(n)) return "bunch";
    if (/\b(spinach|rocket|potato|carrot|onion|sprout|bean|pea)\b/.test(n)) return "bag";
    return "pcs";
  }
  if (category === "Beer, Wine & Spirits") {
    return /\b(beer|lager|ale|ipa|stout|cider|seltzer)\b/.test(n) ? "multipack" : "bottle";
  }
  if (category === "Drinks") return /\b(juice)\b/.test(n) ? "bottle" : "bottle";
  if (category === "Bakery") return /\b(bread|loaf|baguette)\b/.test(n) ? "loaf" : "pack";
  if (category === "Dairy") {
    if (/\b(milk|cream)\b/.test(n)) return "bottle";
    if (/\b(yoghurt|yogurt|cottage|sour cream|ricotta|hommus|hummus|guacamole)\b/.test(n)) return "tub";
    if (/\b(cheese|butter)\b/.test(n)) return "block";
    return "pack";
  }
  if (category === "Meat") return /\b(steak|roast|breast|thigh|mince|chop|fillet|prawn|rib)\b/.test(n) ? "kg" : "pack";
  if (category === "Frozen") return /\b(ice cream|gelato|sorbet)\b/.test(n) ? "tub" : "bag";
  if (category === "Pantry") {
    if (/\b(oil|vinegar|syrup|sauce|dressing|essence)\b/.test(n)) return "bottle";
    if (/\b(jam|butter|salsa|pickle|olive|pesto|spice|powder|dried|vegemite|honey)\b/.test(n)) return "jar";
    if (/\b(flour|sugar|rice|quinoa|lentil)\b/.test(n)) return "bag";
    if (/\b(stock|broth)\b/.test(n)) return "carton";
    return "pack";
  }
  if (category === "Breakfast") return /\b(oats|muesli|granola)\b/.test(n) ? "bag" : "box";
  if (category === "Snacks") return /\b(chip|popcorn|pretzel|nut|almond|cashew|jerky|lollies|mix)\b/.test(n) ? "bag" : "pack";
  return "pack";
}

function singularPluralFallback(name) {
  const lower = name.toLowerCase();
  if (lower.endsWith("ies") && lower.length > 4) return `${lower.slice(0, -3)}y`;
  if (lower.endsWith("s") && !lower.endsWith("ss") && lower.length > 3) return lower.slice(0, -1);
  if (lower.endsWith("y") && !/[aeiou]y$/.test(lower)) return `${lower.slice(0, -1)}ies`;
  return `${lower}s`;
}

async function main() {
  const refresh = process.argv.includes("--refresh-cache");

  const offBuf = await fetchWithCache(OFF_CATEGORIES_URL, "off-categories-full.json", refresh);
  const offData = JSON.parse(offBuf.toString("utf8"));
  const offSynsByName = new Map();
  for (const [k, v] of Object.entries(offData)) {
    if (!k.startsWith("en:") || !v?.name?.en) continue;
    const key = String(v.name.en).trim().toLowerCase();
    const syns = Array.isArray(v.synonyms?.en) ? v.synonyms.en : [];
    if (!offSynsByName.has(key)) offSynsByName.set(key, syns);
  }

  const foundationZip = await fetchWithCache(USDA_FOUNDATION_URL, "usda-foundation-2024.zip", refresh);
  const srLegacyZip = await fetchWithCache(USDA_SR_LEGACY_URL, "usda-sr-legacy-2021.zip", refresh);
  const foundationJson = extractZipJson(foundationZip);
  const srLegacyJson = extractZipJson(srLegacyZip);
  const usdaFoods = [
    ...(foundationJson.FoundationFoods || []),
    ...(srLegacyJson.SRLegacyFoods || []),
  ];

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

  // 1. Curated AU & NZ flagship items
  for (const [name, category, unit, syns] of CURATED_AU_NZ) {
    addItem(name, category, unit, syns);
  }
  const curatedCount = items.length;

  // 2. USDA FoodData Central localized to AU/NZ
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

  // 3. AU/NZ-localized shared long-tail staples
  let localizedAdded = 0;
  if (fs.existsSync(UK_SEED_PATH)) {
    const ukItems = JSON.parse(fs.readFileSync(UK_SEED_PATH, "utf8"));
    for (const uk of ukItems) {
      if (!uk?.name || typeof uk.name !== "string") continue;
      if (UK_ONLY_BRAND_RE.test(uk.name)) continue;

      let category = uk.category;
      if (!CATEGORIES.has(category)) continue;

      const localizedName = localizeToAuNz(uk.name);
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

      const rawSyns = Array.isArray(uk.synonyms)
        ? uk.synonyms
            .filter((s) => typeof s === "string" && !UK_ONLY_BRAND_RE.test(s))
            .map((s) => localizeToAuNz(s).toLowerCase())
        : [];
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

  const byCategory = {};
  for (const it of items) {
    byCategory[it.category] = (byCategory[it.category] || 0) + 1;
  }

  console.log(`\nWrote ${items.length.toLocaleString("en-US")} items to ${OUT_PATH}`);
  console.log(`  Curated AU/NZ flagship items:    ${curatedCount}`);
  console.log(`  USDA FoodData Central additions: ${usdaAdded}`);
  console.log(`  AU/NZ-localized long-tail items: ${localizedAdded}`);
  console.log(`  Category breakdown:`, byCategory);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
