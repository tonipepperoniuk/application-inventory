#!/usr/bin/env python3
"""
Shared logic for the Listi UK grocery catalog pipeline:
  - canonical categories & units
  - recipe-noise detection for imported names
  - an ordered, word-boundary keyword classifier used to (a) categorise salvaged
    imports and (b) cross-check authored categories (disagreements are reported)
  - structural validation

The category policy is documented in CATALOG_GUIDELINES.md.
"""
import re

CATEGORIES = [
    "Produce", "Bakery", "Dairy", "Meat", "Pantry", "Breakfast",
    "Snacks", "Drinks", "Frozen", "Household", "Personal Care", "Baby & Pet",
]

UNITS = {
    "pcs", "bottle", "kg", "pack", "pot", "box", "loaf", "can", "bag", "jar", "tub",
    "punnet", "block", "roll", "carton", "multipack", "tube", "bunch", "wedge", "bar",
    "pouch", "ball", "spray", "pair", "tin", "tray", "sachet",
}

# Synonyms that are so generic they would hijack unrelated queries in the
# engine's single-token match stage. They may only appear as a product *name*.
GENERIC_SYNONYM_BLOCKLIST = {
    "sauce", "oil", "cream", "mix", "food", "fresh", "pack", "box", "bag", "tin", "can",
    "jar", "bottle", "frozen", "dried", "ground", "whole", "organic", "free", "range",
    "large", "small", "medium", "light", "dark", "white", "red", "green", "black", "brown",
    "sweet", "hot", "cold", "plain", "natural", "classic", "original", "mini", "extra",
    "salt", "powder", "juice", "water", "milk", "butter", "cheese", "meat", "fish",
    "chocolate", "sugar", "drink", "snack", "spread", "dip", "soup", "bread", "cake",
    "roll", "rolls", "bar", "bars", "pie", "wine", "beer", "tea", "coffee", "cleaner",
    "spray", "wash", "wipes", "liquid", "paper", "bags", "set", "kit", "gel", "tablets",
}

# --- Recipe-noise detection ---------------------------------------------------
_NOISE_START = re.compile(r"^(of|to|or|and|for|with|a|an|the|in|from|all|your|some|any|each|per|pk|pkt|pkg|ctn|tb|tbs|tbsp|tsp)\b", re.I)
_NOISE_ANY = re.compile(
    r"\b(ounces?|oz|scoops?|servings?|makes|tbsp?|tsp|inch|inches|sheets?|store[- ]bought|"
    r"good quality|your choice|to taste|to top|drippings?|cubed|crumbled|snipped|packed|"
    r"toasted|blanched|chopped|diced|minced|shredded|grated|peeled|halved|melted|softened|"
    r"beaten|boiled|cooked|uncooked|leftover|homemade|optional|divided|rinsed|drained|"
    r"juice of|zest of|juice from|about|approximately|plus|extra for|"
    r"handful|pkt|pkg|ctn|fluid|count|pre-made|pre-prepared|made with|soup spoon|"
    r"for serving|for garnish|cut into|broken into|removed|discarded|reserved|"
    r"room temperature|at room temp|lukewarm|boiling water|tap water|ice water|"
    r"thickly|thinly|finely|coarsely|freshly|lightly|heavily|generous|pinch|dash|"
    r"drizzle|knob of|dollop|sprigs?|stalks?|cloves?|head of|bunch of|handful of|"
    r"bag of|box of|can of|tin of|jar of|bottle of|slices? of|pieces? of|strips? of)\b",
    re.I,
)
_FOREIGN_ONLY = re.compile(
    r"^(?:eier|eieren|huevos|oeufs|ovos|uova|melk|milch|lait|boter|burro|patate|pain|crème|creme)$",
    re.I,
)


def is_noise_name(name: str) -> bool:
    n = name.strip()
    if len(n) < 3 or len(n) > 48:
        return True
    if re.search(r"[0-9]|--|[()\[\]/\\,;:!?*]", n):
        return True
    if _FOREIGN_ONLY.match(n):
        return True
    if _NOISE_START.search(n) or _NOISE_ANY.search(n):
        return True
    if re.search(r"\b(or|and)\b", n, re.I) and not re.search(
        r"\b(salt and|fish and|mac and|bangers and|cheese and|sweet and|salt & |ready salted|pickled onion|bacon and|peas and)\b", n, re.I
    ):
        # "X Or Y" style recipe alternatives are noise; named products with "&" are fine.
        if re.search(r"\bor\b", n, re.I):
            return True
    return False


def tidy_name(name: str) -> str:
    n = re.sub(r"\s+", " ", name.strip())
    n = re.sub(r"'S\b", "'s", n)
    return n


# --- Classifier ---------------------------------------------------------------
def _w(*words):
    return re.compile(r"\b(?:" + "|".join(words) + r")\b", re.I)


# Ordered: first matching rule wins. Each entry is (category, regex).
RULES = [
    # Household laundry/cleaning cues that beat Personal Care/Baby ("baby laundry detergent", "adult diapers" -> PC)
    ("Household", _w(r"laundry", r"detergent", r"dish soap", r"washing[- ]up", r"dishwasher", r"fabric (?:conditioner|softener)",
                     r"toilet (?:roll|rolls|paper|cleaner|duck|brush|tissue|gel)", r"kitchen (?:roll|towel|towels|foil)",
                     r"bin (?:bags?|liners?)", r"trash bags?", r"garbage bags?", r"refuse (?:sacks?|bags?)",
                     r"dryer sheets?", r"freezer bags?", r"sandwich bags?", r"food bags?", r"caddy liners?")),
    ("Personal Care", _w(r"adult diapers?", r"incontinence", r"bath sponge", r"body sponge", r"loofah", r"pumice stone", r"makeup sponges?")),
    ("Bakery", _w(r"ice cream cones?", r"wafer cones?", r"waffle cones?")),
    # Baby & Pet (incl. baby/pet toiletries, vitamins, flea care)
    ("Baby & Pet", _w(r"nappy", r"nappies", r"diapers?", r"baby wipes?", r"baby food", r"baby milk", r"infant",
                      r"toddler", r"baby (?:shampoo|lotion|oil|powder|bath|toothbrush|toothpaste|cereal|rice|snacks?|formula|drinks?)",
                      r"(?:cat|dog|pet|puppy|kitten)s? (?:food|litter|treats?|chews?|biscuits?|shampoo|flea|vitamins?|toy|toys|bones?|wipes|toothbrush|toothpaste|milk|care|training)",
                      r"flea (?:shampoo|treatment|spray|collar)", r"puppy", r"kitten", r"bird (?:seed|food)",
                      r"fish food", r"rabbit food", r"hamster", r"dentastix", r"pouches for (?:cats|dogs)",
                      r"formula milk", r"sterilising", r"teething", r"dummy", r"pull[- ]ups?", r"guinea pig")),
    # Frozen
    ("Frozen", _w(r"frozen", r"ice[- ]cream", r"sorbet", r"gelato", r"ice lollies", r"ice lolly", r"oven chips",
                  r"fish fingers?", r"toaster waffles?", r"potato waffles?", r"hash browns?", r"potato croquettes?",
                  r"ice cubes?", r"crushed ice", r"cornetto", r"magnum", r"ben (?:and|&) jerry'?s?", r"frozen yoghurt",
                  r"crispy chicken dippers", r"home chips", r"golden yorkshire puddings",
                  r"popsicles?", r"waffles? frozen", r"tater tots", r"golden gaytime", r"hokey pokey", r"chiko rolls?")),
    # Personal care
    ("Personal Care", _w(r"shampoo", r"(?:hair )?conditioner(?!\s|$)|hair conditioner", r"toothpaste", r"toothbrush(?:es)?", r"deodorants?", r"anti-?perspirant",
                         r"shower gel", r"body wash", r"razors?", r"shaving", r"mouthwash", r"tampons?", r"sanitary (?:towels?|pads?)",
                         r"panty liners?", r"paracetamol", r"ibuprofen", r"aspirin", r"plasters?", r"moisturi[sz]er", r"body lotion",
                         r"hand cream", r"face (?:wash|cream|mask|wipes)", r"sun ?(?:cream|screen|lotion)", r"hand wash", r"hand soap", r"hand sanitiser",
                         r"(?:bar |liquid )?soap(?! powder| flakes)", r"cotton (?:pads?|buds?|wool|balls?|swabs?)", r"make-?up", r"mascara", r"lipstick", r"lip balm", r"nail (?:varnish|polish)",
                         r"perfume", r"aftershave", r"hair (?:spray|gel|dye|wax|mousse|brush)", r"dental floss", r"floss", r"antiseptic",
                         r"vitamins?", r"cold (?:and|&) flu", r"cough", r"lozenges?", r"allergy", r"hay ?fever", r"antihistamine",
                         r"bath (?:foam|bomb|salts)", r"bubble bath", r"talc", r"condoms?", r"pregnancy test", r"contact lens",
                         r"eye drops", r"cetirizine", r"loratadine", r"rehydration", r"indigestion", r"gaviscon", r"deep heat",
                         r"painkillers?", r"suncream", r"sunscreen", r"insect repellent", r"papaw",
                         r"rubbing alcohol", r"hydrogen peroxide", r"witch hazel", r"aloe vera gel", r"jojoba oil",
                         r"essential oils?", r"whey protein", r"collagen", r"protein powder")),
    # Household
    ("Household", _w(r"bleach", r"detergent", r"washing[- ]up", r"dishwasher", r"laundry", r"fabric (?:conditioner|softener)",
                     r"washing (?:powder|liquid|capsules|tablets|pods)", r"toilet (?:roll|rolls|paper|cleaner|duck|brush|tissue|gel)",
                     r"kitchen (?:roll|towel|towels|foil)", r"(?:aluminium |aluminum |tin )?foil", r"cling ?film", r"bin (?:bags?|liners?)",
                     r"refuse (?:sacks?|bags?)", r"(?:dish |scourer |cleaning )?sponges?(?! cake| pudding| fingers| mix)", r"scourers?", r"air fresheners?", r"batteries", r"light ?bulbs?",
                     r"candles?", r"matches", r"tissues", r"napkins", r"serviettes", r"disinfectant", r"antibacterial (?:spray|wipes)",
                     r"surface (?:spray|cleaner|wipes)", r"all[- ]purpose cleaner", r"mops?", r"freezer bags?", r"sandwich bags?", r"food bags?",
                     r"baking (?:paper|parchment)", r"parchment paper", r"wax(?:ed)? paper", r"greaseproof", r"coffee filters?",
                     r"limescale", r"descaler", r"drain (?:unblocker|cleaner)", r"oven cleaner", r"glass cleaner",
                     r"(?:furniture|shoe|floor|metal|brass|silver|wood|boot) polish",
                     r"dusters?", r"rubber gloves?", r"marigolds?", r"dishcloths?", r"tea towels?", r"carrier bags?",
                     r"cleaning", r"fairy(?!\s+cakes?)", r"persil", r"ariel", r"comfort", r"domestos", r"dettol", r"flash", r"vanish",
                     r"paper (?:plates?|cups?|towels?)", r"plastic (?:cups?|cutlery|plates?|wrap)", r"cocktail sticks?", r"(?:wooden |bamboo )?skewers?", r"toothpicks?",
                     r"party (?:bags?|poppers?)", r"wrapping paper", r"gift (?:bags?|wrap)", r"christmas cards?", r"sticky tape",
                     r"fly spray", r"insect", r"slug", r"weed ?killer", r"plant food", r"compost", r"tea ?lights?", r"trash bags?",
                     r"dryer sheets?", r"car wash", r"lighter fluid", r"steel wool")),
    # Produce cues that would otherwise match Snacks/Drinks/Pantry ("butternut squash", "fresh mint", "runner beans", "green beans")
    # Note: must NOT catch dried/ground herbs/spices or seeds ("dried mint", "coriander seeds", "ginger ground")
    ("Produce", _w(r"butternut squash", r"acorn squash", r"spaghetti squash", r"gem squash",
                   r"(?:green|runner|french|broad) beans",
                   r"fresh (?:mint|rosemary|basil|coriander|parsley|thyme|dill|sage|chives|ginger)",
                   r"sweet cherries", r"sweet potatoes?")),
    # Pantry cues that must beat Dairy/Drinks/Produce/Meat keywords
    ("Pantry", _w(r"canned", r"tinned", r"in (?:tomato|brine|oil|spring water|olive oil|sunflower oil|chilli oil|sauce|juice|syrup|water)",
                  r"dried", r"dry (?:sage|thyme|oregano|basil|parsley|rosemary|mint|dill|beans|peas)", r"powder", r"pwd",
                  r"(?:ginger|cumin|coriander|nutmeg|cinnamon|cloves|allspice|cardamom|turmeric|paprika|pepper|mustard) (?:ground|seeds?)",
                  r"ground (?:ginger|cumin|coriander|nutmeg|cinnamon|cloves|allspice|cardamom|turmeric|paprika)",
                  r"water chestnuts?", r"stock (?:cubes?|pots?)", r"broth", r"bouillon", r"gravy",
                  r"tomato (?:puree|paste|ketchup|passata)", r"passata", r"ketchup", r"mayonnaise", r"mustard",
                  r"(?:apple|pumpkin|cookie|nut|almond|cashew|hazelnut|peanut) butter", r"chocolate spread",
                  r"anchov(?:y|ies)", r"allspice", r"anise", r"paste",
                  r"coconut (?:milk|cream)", r"baked beans", r"vinegar", r"cooking oil", r"olive oil", r"vegetable oil",
                  r"sunflower oil", r"rapeseed oil", r"sesame oil", r"coconut oil", r"flour", r"baking (?:powder|soda)",
                  r"bicarbonate", r"yeast", r"cornflour", r"icing sugar", r"caster sugar", r"granulated sugar", r"brown sugar",
                  r"sweetener", r"syrup", r"honey", r"jam", r"marmalade", r"chutney", r"pickle(?:s|d)?", r"relish", r"sauce",
                  r"seasoning", r"spice", r"paprika", r"cumin", r"turmeric", r"cinnamon", r"nutmeg", r"oregano", r"cayenne",
                  r"risotto", r"pasta", r"spaghetti", r"penne", r"fusilli", r"tagliatelle", r"lasagne sheets", r"macaroni", r"noodles?",
                  r"rice", r"couscous", r"quinoa", r"lentils?", r"chickpeas", r"beans", r"pulses", r"tahini",
                  r"pesto", r"soup", r"custard powder", r"jelly", r"extract", r"essence", r"food colouring", r"sprinkles",
                  r"evaporated milk", r"condensed milk", r"fig spread",
                  r"cake mix", r"pancake mix", r"pastry mix", r"taco (?:kit|shells?|seasoning)", r"fajita (?:kit|seasoning)",
                  r"sea salt", r"table salt", r"black pepper", r"peppercorns", r"table sauce", r"curry paste", r"curry powder",
                  r"pine nuts", r"almonds", r"walnuts", r"pecans", r"hazelnuts", r"cashews? nuts", r"desiccated coconut",
                  r"raisins", r"sultanas", r"currants", r"dates", r"dried fruit", r"prunes", r"apricots dried", r"seeds",
                  r"tuna(?! steak)", r"sardines", r"anchovies", r"pilchards", r"mackerel fillets? in")),
    # Breakfast teas before Drinks so herbal/camomile teas land in Breakfast
    ("Breakfast", _w(r"(?:camomile|chamomile|peppermint|green|black|herbal|earl grey|oolong|chai|rooibos) teas?")),
    # Drinks
    ("Drinks", _w(r"juice", r"squash", r"cordial", r"lemonade", r"cola", r"coke", r"pepsi", r"fanta", r"sprite", r"tonic",
                  r"(?:mineral|sparkling|still|spring|coconut|soda) water", r"vitamin water", r"water(?! chestnut| cress| biscuit| crackers| bath)", r"beer", r"lager", r"ale", r"stout", r"cider",
                  r"wine", r"prosecco", r"champagne", r"cava", r"vodka", r"gin", r"rum", r"whisky", r"whiskey", r"brandy",
                  r"liqueur", r"sherry", r"port", r"vermouth", r"tequila", r"bourbon", r"baileys", r"energy drink", r"smoothie",
                  r"kombucha", r"ginger (?:beer|ale)", r"iced tea", r"ice tea", r"mixer", r"red bull", r"lucozade", r"ribena",
                  r"robinsons", r"vimto", r"irn-?bru", r"dr pepper", r"7up", r"schweppes", r"pimm'?s", r"aperol", r"prosecco",
                  r"rose wine", r"alcohol[- ]free", r"mulled wine", r"eggnog", r"shandy", r"hard seltzer", r"seltzer",
                  r"sports drink", r"protein (?:shake|drink)", r"milkshake", r"drinking yoghurt")),
    # Breakfast
    ("Breakfast", _w(r"cereal", r"porridge", r"oats", r"muesli", r"granola", r"cornflakes", r"weetabix", r"shreddies", r"cheerios",
                     r"coco pops", r"frosties", r"rice krispies", r"special k", r"bran flakes", r"ready brek", r"readybrek",
                     r"tea ?bags?", r"tea", r"coffee", r"espresso", r"nescaf[eé]", r"hot chocolate", r"drinking chocolate", r"horlicks",
                     r"ovaltine", r"cocoa", r"instant coffee", r"coffee (?:pods?|capsules?|beans?)", r"breakfast", r"pop-?tarts?",
                     r"cereal bars?", r"pancake syrup", r"golden syrup")),
    # Snacks
    ("Snacks", _w(r"crisps?", r"biscuits?", r"cookies?", r"chocolate", r"boiled sweets|gummy sweets|haribo|swizzels|sweets(?!(?: potato| corn| cherries| pepper))", r"popcorn", r"pretzels?", r"crackers?", r"roasted peanuts", r"salted peanuts",
                  r"peanuts", r"cashews", r"gummies", r"jelly babies", r"wine gums", r"mint imperials|extra strong mints|polo mints|peppermint sweets|murray mints", r"chewing gum", r"gum",
                  r"liquorice", r"toffee", r"fudge", r"marshmallows?", r"flapjacks?", r"cereal bars?", r"snack bars?", r"protein bars?",
                  r"rice cakes?", r"oatcakes?", r"pringles", r"doritos", r"wotsits", r"quavers", r"hula hoops", r"kettle chips",
                  r"tortilla chips", r"nachos", r"twiglets", r"mini cheddars", r"jaffa cakes", r"digestives?", r"hobnobs?",
                  r"kit ?kat", r"mars bar", r"snickers", r"twix", r"bounty", r"galaxy", r"cadbury dairy milk", r"lindor", r"maltesers", r"smarties",
                  r"fruit pastilles", r"fruit gums", r"tic tac", r"trail mix", r"biltong", r"jerky", r"pork scratchings",
                  r"scratchings", r"bombay mix", r"fruit snacks?", r"dried mango", r"seaweed snacks?", r"dark chocolate",
                  r"milk chocolate", r"white chocolate", r"sweet ?treats?", r"candy", r"lollipops?", r"turkish delight")),
    # Bakery
    ("Bakery", _w(r"bread", r"loaf", r"loaves", r"rolls?", r"buns?", r"bagels?", r"crumpets?", r"croissants?", r"pastr(?:y|ies)",
                  r"cakes?", r"muffins?", r"pitta", r"naan", r"wraps?", r"tortillas?", r"baguettes?", r"scones?", r"doughnuts?",
                  r"donuts?", r"brioche", r"ciabatta", r"flatbreads?", r"pancakes?", r"sourdough", r"focaccia", r"teacakes?",
                  r"bloomer", r"batch", r"bap", r"baps", r"cobs?", r"pain au chocolat", r"danish", r"eclairs?", r"profiteroles?",
                  r"victoria sponge", r"battenberg", r"swiss roll", r"brownies?", r"cupcakes?", r"cheesecake", r"tarts?", r"pies?",
                  r"mince pies?", r"sausage rolls?", r"yorkshire puddings?", r"stuffing", r"breadcrumbs", r"croutons", r"pizza bases?",
                  r"pizza dough", r"flapjack", r"hot cross buns?", r"panettone", r"stollen", r"crusty", r"bridge rolls?", r"submarine rolls?",
                  r"ice cream cones?", r"wafer cones?")),
    # Dairy & chilled
    ("Dairy", _w(r"milk", r"butter", r"cheese", r"cheddar", r"mozzarella", r"parmesan", r"brie", r"camembert", r"feta", r"halloumi",
                 r"ricotta", r"mascarpone", r"yogh?urts?", r"cream", r"cr[eè]me fra[iî]che", r"eggs?", r"margarine", r"spread",
                 r"custard", r"fromage frais", r"kefir", r"skyr", r"cottage cheese", r"cream cheese", r"double cream", r"single cream",
                 r"whipping cream", r"sour cream", r"clotted cream", r"oat (?:drink|milk)", r"soya? (?:drink|milk)", r"almond (?:drink|milk)",
                 r"hummus", r"houmous", r"dips?", r"tzatziki", r"guacamole", r"salsa chilled", r"coleslaw", r"lurpak", r"flora",
                 r"anchor", r"philadelphia", r"babybel", r"dairylea", r"cathedral city", r"yeo valley", r"muller", r"activia",
                 r"actimel", r"petits filous", r"onken", r"rice pudding", r"chilled dessert", r"trifle", r"mousse", r"cheesestrings?",
                 r"pasta (?:fresh|sauce fresh)", r"fresh pasta", r"fresh sauce", r"quorn", r"tofu", r"tempeh", r"vegan (?:cheese|butter)",
                 r"ghee", r"lard", r"suet", r"dripping")),
    # Meat & fish (fresh/chilled)
    ("Meat", _w(r"chicken", r"beef", r"pork", r"lamb", r"turkey", r"duck", r"goose", r"venison", r"rabbit", r"bacon", r"sausages?",
                r"ham", r"gammon", r"steaks?", r"mince", r"burgers?", r"meatballs?", r"salmon", r"cod", r"haddock", r"prawns?",
                r"shrimps?", r"mackerel", r"trout", r"sea bass", r"sea bream", r"plaice", r"tuna steaks?", r"fish(?! fingers)", r"seafood",
                r"mussels?", r"scallops?", r"crab", r"lobster", r"squid", r"calamari", r"kippers?", r"smoked salmon", r"chorizo",
                r"salami", r"pepperoni", r"prosciutto", r"pastrami", r"pate", r"pâté", r"black pudding", r"brisket", r"ribs?",
                r"drumsticks?", r"thighs?", r"wings?", r"breast", r"fillets?", r"loin", r"shoulder", r"liver", r"kidneys?",
                r"oxtail", r"gizzards?", r"chipolatas?", r"hot dogs?", r"frankfurters?", r"cooked meats?", r"pulled pork",
                r"pork pies?", r"scotch eggs?", r"haggis", r"pancetta", r"biltong?")),
    # Produce
    ("Produce", _w(r"apples?", r"bananas?", r"pears?", r"oranges?", r"satsumas?", r"clementines?", r"mandarins?", r"lemons?", r"limes?",
                   r"grapes?", r"strawberr(?:y|ies)", r"blueberr(?:y|ies)", r"raspberr(?:y|ies)", r"blackberr(?:y|ies)", r"cherr(?:y|ies)",
                   r"plums?", r"peach(?:es)?", r"nectarines?", r"apricots?", r"melons?", r"watermelons?", r"pineapples?", r"mangos?",
                   r"mangoes", r"papayas?", r"kiwis?", r"pomegranates?", r"figs?", r"rhubarb", r"avocados?", r"potatoes?", r"onions?",
                   r"shallots?", r"garlic", r"ginger", r"carrots?", r"parsnips?", r"swedes?", r"turnips?", r"beetroots?", r"radish(?:es)?",
                   r"celery", r"celeriac", r"leeks?", r"broccoli", r"cauliflower", r"cabbages?", r"kale", r"sprouts", r"spinach",
                   r"lettuce", r"rocket", r"watercress", r"salad", r"cucumbers?", r"tomato(?:es)?", r"peppers?", r"chill(?:i|ies|is)",
                   r"courgettes?", r"aubergines?", r"marrows?", r"squash", r"pumpkins?", r"sweetcorn", r"corn on the cob", r"peas",
                   r"mange ?tout", r"sugar snap", r"green beans?", r"runner beans?", r"broad beans?", r"asparagus", r"artichokes?",
                   r"fennel", r"mushrooms?", r"spring onions?", r"pak choi", r"bok choy", r"sweet potatoes?", r"yams?", r"cassava",
                   r"plantains?", r"coriander", r"parsley", r"basil", r"mint", r"thyme", r"rosemary", r"sage", r"dill", r"chives",
                   r"tarragon", r"lemongrass", r"herbs?", r"berries", r"fruit", r"veg(?:etables?)?", r"lychees?", r"passion ?fruit",
                   r"coconuts?", r"dragon ?fruit", r"physalis", r"kumquats?", r"grapefruits?", r"pomelo", r"tangerines?", r"beansprouts?",
                   r"samphire", r"horseradish", r"jalape[nñ]os?")),
]

_COMPILED = [(c, rx) for c, rx in RULES]

# Cues that mean "this is not a fresh-produce / fresh-meat item" even if a keyword matches later.
_PREPARED = _w(r"canned", r"tinned", r"jar(?:red)?", r"pickled", r"dried", r"powder", r"sauce", r"paste", r"puree", r"purée",
               r"chutney", r"jam", r"stock", r"soup", r"crisps", r"chips", r"flavou?r(?:ed)?", r"seasoning", r"dressing",
               r"oil", r"vinegar", r"pie", r"pasty", r"roll")


def classify(name: str):
    """Return the category the keyword rules believe `name` belongs to, or None."""
    n = name.lower()
    for category, rx in _COMPILED:
        if rx.search(n):
            return category
    return None


_CULINARY_REDUPLICATIONS = {"cara", "mahi", "peri", "pili", "cous", "agar", "bon", "cha"}


def _has_stuttered_words(name: str) -> bool:
    words = name.lower().split()
    for i in range(len(words) - 1):
        w1 = words[i].rstrip("s")
        w2 = words[i + 1].rstrip("s")
        if len(w1) >= 3 and w1 == w2 and w1 not in _CULINARY_REDUPLICATIONS:
            return True
    return False


def validate_entry(e: dict):
    """Return a list of structural problems for one catalog entry."""
    errs = []
    for k in ("name", "category", "unit", "synonyms"):
        if k not in e:
            errs.append(f"missing key '{k}'")
    if errs:
        return errs
    if not isinstance(e["name"], str) or not e["name"].strip():
        errs.append("empty name")
    if e["category"] not in CATEGORIES:
        errs.append(f"invalid category {e['category']!r}")
    if e["unit"] not in UNITS:
        errs.append(f"invalid unit {e['unit']!r}")
    if not isinstance(e["synonyms"], list) or not all(isinstance(s, str) and s.strip() for s in e["synonyms"]):
        errs.append("synonyms must be a list of non-empty strings")
    elif not e["synonyms"]:
        errs.append("needs at least one synonym")
    if isinstance(e.get("name"), str) and is_noise_name(e["name"]):
        errs.append("name looks like recipe noise")
    if isinstance(e.get("name"), str) and _has_stuttered_words(e["name"]):
        errs.append("name has stuttered duplicate words")
    return errs
