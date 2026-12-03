"""Builds vercel.json redirects from the old WordPress site (inventoryclerkdirect.co.uk) to the new pages.
Old town URLs were /location/united-kingdom/uk/<slug>/. Matching is by slug against data/content/pages.json,
with a hand list for names that changed or exist in more than one county."""
import json, collections

OLD = [r'(www\.)?inventoryclerkdirect\.co\.uk']  # one regex covers both hosts
NEW = 'https://propertyinventorydirect.co.uk'

FIX = {
    'warwick': 'warwickshire/warwick', 'tamworth': 'staffordshire/tamworth', 'sudbury': 'suffolk/sudbury',
    'bangor': 'county-down/bangor', 'whitchurch': 'shropshire/whitchurch-shropshire',
    'westminster': 'greater-london/city-of-westminster', 'watford': 'hertfordshire/watford-watford',
    'walton-upon-thames': 'surrey/walton-on-thames', 'swindon': 'wiltshire/swindon-swindon',
    'southend': 'essex/southend-on-sea', 'sandhurst': 'berkshire/sandhurst-bracknell-forest',
    'saint-neots': 'cambridgeshire/st-neots', 'saint-ives': 'cornwall/st-ives-cornwall',
    'saint-helens': 'merseyside/st-helens-st-helens', 'saint-austell': 'cornwall/st-austell',
    'saint-annes-on-the-sea': 'lancashire/lytham-st-annes', 'saint-andrews': 'fife/st-andrews',
    'saint-albans': 'hertfordshire/st-albans', 'redhill': 'surrey/redhill-reigate-and-banstead',
    'preston': 'lancashire/preston-preston', 'north-shields': 'tyne-and-wear/tynemouth',
    'newtown': 'powys/newtown-powys', 'newport': 'newport/newport-newport',
    'newark-upon-trent': 'nottinghamshire/newark-on-trent', 'mansfield': 'nottinghamshire/mansfield-mansfield',
    'hythe': 'kent/hythe-folkestone-and-hythe', 'horley': 'surrey/horley-reigate-and-banstead',
    'great-driffield': 'east-riding-of-yorkshire/driffield', 'gillingham': 'kent/gillingham-medway',
    'dudley': 'west-midlands/dudley-dudley', 'dorchester': 'dorset/dorchester-dorset', 'cwmbran': 'torfaen/cwmbran',
    'christchurch': 'dorset/christchurch-bournemouth-christchurch-and-poole',
    'chippenham': 'wiltshire/chippenham-wiltshire', 'cambridge': 'cambridgeshire/cambridge-cambridge',
    'buxton': 'derbyshire/buxton-high-peak', 'bury-saint-edmunds': 'suffolk/bury-st-edmunds',
    'bury': 'greater-manchester/bury-bury', 'brighton': 'east-sussex/brighton-and-hove',
    'bolton': 'greater-manchester/bolton-bolton', 'blyth': 'northumberland/blyth-northumberland',
    'blackburn': 'lancashire/blackburn-blackburn-with-darwen', 'berkhampstead': 'hertfordshire/berkhamsted',
    'barry': 'vale-of-glamorgan/barry-vale-of-glamorgan', 'ashington': 'northumberland/ashington-northumberland',
    'alton': 'hampshire/alton-east-hampshire', 'abingdon': 'oxfordshire/abingdon-on-thames',
}
CLERKS = {
    'property-inventory-services-guildford-inventory-to-go': 'inventory-to-go',
    'ebor-property-co': 'ebor-property-co', 'ebor-property-co-selby': 'ebor-property-co',
    'ebor-property-co-easingwold': 'ebor-property-co', 'pocklington': 'ebor-property-co',
    'property_inventory_malton': 'ebor-property-co',
    'london-primeview-property-services': 'primeview-property-services',
    'primeview-property-services-kensington-chelsea': 'primeview-property-services',
    'primeview-property-services-hammersmith-fulham': 'primeview-property-services',
    'primeview-property-services-westminister': 'primeview-property-services',
    'cornwall-lockwood-property-management': 'lockwood-property-management',
    'property-inventory-liverpool-north-west-inventory': 'north-west-inventory',
}
PAGES = {
    '/add-listing': '/for-clerks/claim/', '/supplier': '/for-clerks/', '/about': '/how-it-works/',
    '/contact': '/contact/', '/privacy-policy': '/privacy/', '/terms-and-conditions': '/terms/',
}

pages = json.load(open('data/content/pages.json'))
by = collections.defaultdict(list)
for k in pages:
    by[k.split('/')[1]].append(k)

old = open('data/redirects/old_slugs.txt').read().split()
rules = []
def add(src, dest):
    for h in OLD:
        rules.append({'source': src + '{/}?', 'has': [{'type': 'host', 'value': h}],
                      'destination': NEW + dest, 'permanent': True})

for s in old:
    key = FIX.get(s) or (by[s][0] if len(by[s]) == 1 else None)
    assert key and key in pages, s
    add(f'/location/united-kingdom/uk/{s}', f'/property-inventory/{key}/')
for s, c in CLERKS.items():
    add(f'/places/{s}', f'/clerks/{c}/')
for s, d in PAGES.items():
    add(s, d)
# Anything else on the old site: towns index, product/territory pages, then the homepage.
for h in OLD:
    rules += [
        {'source': '/location/:p*', 'has': [{'type': 'host', 'value': h}], 'destination': NEW + '/property-inventory/', 'permanent': True},
        {'source': '/places/:p*', 'has': [{'type': 'host', 'value': h}], 'destination': NEW + '/property-inventory/', 'permanent': True},
        {'source': '/product/:p*', 'has': [{'type': 'host', 'value': h}], 'destination': NEW + '/for-clerks/', 'permanent': True},
        {'source': '/product-category/:p*', 'has': [{'type': 'host', 'value': h}], 'destination': NEW + '/for-clerks/', 'permanent': True},
        {'source': '/:p*', 'has': [{'type': 'host', 'value': h}], 'destination': NEW + '/', 'permanent': True},
    ]
cfg = {'crons': [{'path': '/api/cron/daily/', 'schedule': '0 7 * * *'}], 'redirects': rules}
json.dump(cfg, open('vercel.json', 'w'), indent=1)
print(len(rules), 'rules')
