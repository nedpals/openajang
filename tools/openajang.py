#!/usr/bin/env python3
"""Local OpenAjang validator, bounded discovery helper and output adapters.
No network fetches. This is not an SSRF-safe production URL resolver.
"""
import argparse, copy, datetime as dt, json, math, re, sys
from decimal import Decimal, localcontext
from email.headerregistry import Address
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import unquote, urljoin, urlsplit, urlunsplit
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError
import jsonschema, pycountry
from rfc3986_validator import validate_rfc3986
from langcodes.tag_parser import parse_tag

ROOT=Path(__file__).resolve().parents[1]
MEDIA='application/vnd.openajang+json'
DATE_RE=re.compile(r'^\d{4}-\d{2}-\d{2}$')
STAMP_RE=re.compile(r'^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(\.\d{1,6})?(Z|[+-]\d{2}:\d{2})$')
NON_BLANK_RE=re.compile('[^\u0009-\u000D\u001C-\u0020\u0085\u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF]')
URI_ASCII_RE=re.compile(r'^[\x21-\x7e]+$')
FORBIDDEN_HOST_CHARS=set('\x00\t\n\r #/:<>?@[\\]^|%')
PLACEHOLDER_VENUES=('tba','tbd','to be announced')
TOP_LEVEL_OPTIONAL_FIELDS=('$schema','id','summary','description','language','status_note','ends_at','time_zone','co_organizers','publisher','registration','tickets','image','tags','series','same_as','extensions')
PARTY_OPTIONAL_FIELDS=('id','url','email','phone')
ADDRESS_OPTIONAL_FIELDS=('street','locality','region','postal_code','country')
VIRTUAL_OPTIONAL_FIELDS=('status','url','platform','instructions')
REGISTRATION_OPTIONAL_FIELDS=('url','status','opens_at','closes_at','instructions')
TICKET_OPTIONAL_FIELDS=('description','url','seller','price','availability','sales_start','sales_end')
IMAGE_OPTIONAL_FIELDS=('alt','width','height')
SERIES_OPTIONAL_FIELDS=('title','url')
class Invalid(ValueError):pass

def parse_stamp(value):
    m=STAMP_RE.fullmatch(value)
    if not m or m[3]=='-00:00':raise Invalid('Expected known-offset date-time')
    if m[3]!='Z' and (int(m[3][1:3])>23 or int(m[3][4:])>59):raise Invalid('Invalid offset')
    base=dt.datetime.fromisoformat(m[1]+('+00:00' if m[3]=='Z' else m[3]))
    offset=base.utcoffset() or dt.timedelta(0)
    delta=base.replace(tzinfo=None)-dt.datetime(1970,1,1)
    epoch=delta.days*86400+delta.seconds-int(offset.total_seconds())
    frac=(m[2] or '')[1:]
    if not frac:return Decimal(epoch)
    # Add the fraction with enough precision to keep every published digit.
    with localcontext() as ctx:
        ctx.prec=max(28,len(str(abs(epoch)))+len(frac)+4)
        return Decimal(epoch)+Decimal('0.'+frac)

def parse_date(value):
    if not DATE_RE.fullmatch(value):raise Invalid('Expected full-date')
    return dt.date.fromisoformat(value)

def uri_ok(value):
    if not isinstance(value,str) or not URI_ASCII_RE.fullmatch(value):return False
    return validate_rfc3986(value,rule='URI') is not None

def url_ok(value):
    if not isinstance(value,str) or not uri_ok(value) or '\\' in value:return False
    match=re.match(r'^([A-Za-z][A-Za-z0-9+.-]*)://([^/?#]*)',value)
    if not match or match[1].lower() not in ('http','https'):return False
    authority=match[2]
    if not authority or '@' in authority:return False
    try:
        p=urlsplit(value)
        if p.scheme.lower() not in ('http','https') or not p.hostname:return False
        if p.username is not None or p.password is not None:return False
        port=p.port
        if port is not None and not (0<port<65536):return False
        if not authority.startswith('['):
            hostname=unquote(p.hostname,errors='strict')
            if any(ch.isspace() or ord(ch)<0x20 or 0x7f<=ord(ch)<=0x9f or ch in FORBIDDEN_HOST_CHARS for ch in hostname):return False
        return True
    except (ValueError,UnicodeError):return False

def email_ok(value):
    try:
        a=Address(addr_spec=value)
        return bool(a.username and a.domain) and not re.search(r'[\r\n]',value)
    except (ValueError,TypeError):return False

def language_ok(value):
    try:parse_tag(value);return True
    except (ValueError,TypeError):return False

def zone_ok(value):
    try:ZoneInfo(value);return True
    except (ZoneInfoNotFoundError,ValueError):return False

CHECKER=jsonschema.FormatChecker()
for name,fn in {'oa-url':url_ok,'oa-uri':uri_ok,'oa-email':email_ok,'oa-language':language_ok,'oa-zone':zone_ok,'oa-country':lambda s:pycountry.countries.get(alpha_2=s) is not None,'oa-currency':lambda s:pycountry.currencies.get(alpha_3=s) is not None,'oa-date':lambda s:bool(parse_date(s)),'oa-date-time':lambda s:parse_stamp(s) is not None}.items():
    CHECKER.checks(name,raises=(ValueError,TypeError,OverflowError))(fn)
SCHEMA=json.loads((ROOT/'schema/0.1/event.json').read_text())
SCHEMA_URL=SCHEMA['$id']
jsonschema.Draft202012Validator.check_schema(SCHEMA)
VALIDATOR=jsonschema.Draft202012Validator(SCHEMA,format_checker=CHECKER)

def unicode_check(value):
    if isinstance(value,str):
        if any(0xd800<=ord(c)<=0xdfff for c in value):raise Invalid('Unpaired Unicode surrogate')
    elif isinstance(value,dict):
        for k,v in value.items():unicode_check(k);unicode_check(v)
    elif isinstance(value,list):
        for v in value:unicode_check(v)

def pairs(items):
    out={}
    for k,v in items:
        if k in out:raise Invalid('Duplicate JSON property: '+k)
        out[k]=v
    return out

def _json_number(raw):
    try:
        number=float(raw)
    except (OverflowError,ValueError):
        raise Invalid('JSON number is not finite: '+raw)
    if not math.isfinite(number):raise Invalid('JSON number is not finite: '+raw)
    return raw

def _json_int(raw):
    _json_number(raw)
    return int(raw)

def _json_float(raw):
    _json_number(raw)
    return float(raw)

def loads(text):
    result=json.loads(text,object_pairs_hook=pairs,parse_constant=lambda s:(_ for _ in ()).throw(Invalid('Invalid JSON constant '+s)),parse_int=_json_int,parse_float=_json_float)
    unicode_check(result)
    return result

def validate(d):
    unicode_check(d)
    errors=sorted(VALIDATOR.iter_errors(d),key=lambda e:'/'.join(map(str,e.path)))
    if errors:raise Invalid('; '.join('/'+ '/'.join(map(str,e.path))+': '+e.message for e in errors))
    date_only=bool(DATE_RE.fullmatch(d['starts_at']))
    start=parse_date(d['starts_at']) if date_only else parse_stamp(d['starts_at'])
    if 'ends_at' in d:
        end=parse_date(d['ends_at']) if date_only else parse_stamp(d['ends_at'])
        if (end<start if date_only else end<=start):raise Invalid('Event end does not follow start')
    for obj,a,b in [(d.get('registration',{}),'opens_at','closes_at')]+[(t,'sales_start','sales_end') for t in d.get('tickets',[])]:
        if a in obj and b in obj and parse_stamp(obj[b])<=parse_stamp(obj[a]):raise Invalid(b+' must follow '+a)
    for old in d.get('previous_starts_at',[]):
        old_is_date=bool(DATE_RE.fullmatch(old))
        if old_is_date==date_only:
            earlier=parse_date(old) if old_is_date else parse_stamp(old)
            if earlier==start:raise Invalid('History contains current start')
    ticket_ids=[x['id'] for x in d.get('tickets',[])]
    if len(set(ticket_ids))!=len(ticket_ids):raise Invalid('Duplicate ticket IDs')
    tags=[s.casefold() for s in d.get('tags',[])]
    if len(set(tags))!=len(tags):raise Invalid('Duplicate tags after case folding')
    return d

def _is_blank_string(value):
    return isinstance(value,str) and not NON_BLANK_RE.search(value)

def _is_empty_optional(value):
    return value is None or _is_blank_string(value) or (isinstance(value,list) and len(value)==0)

def validate_for_consumer(d):
    """Deep-copy input, normalize harmless optional-field slips, validate strictly, and return warnings."""
    if not isinstance(d,dict):
        return {'valid':False,'errors':[{'code':'invalid','path':'','message':'Document must be a single JSON object'}],'warnings':[]}
    normalized=copy.deepcopy(d)
    warnings=[]

    def strip_empty(obj,base_path,fields):
        for field in fields:
            if field in obj and _is_empty_optional(obj[field]):
                del obj[field]
                warnings.append({'code':'normalized-empty-optional','path':f'{base_path}/{field}','message':f'Removed empty optional field {base_path}/{field}'})

    strip_empty(normalized,'',TOP_LEVEL_OPTIONAL_FIELDS)
    if normalized.get('status')!='rescheduled' and 'previous_starts_at' in normalized and _is_empty_optional(normalized['previous_starts_at']):
        del normalized['previous_starts_at']
        warnings.append({'code':'normalized-empty-optional','path':'/previous_starts_at','message':'Removed empty optional field /previous_starts_at'})

    if 'tags' in normalized and isinstance(normalized['tags'],list):
        seen_tags=set()
        next_tags=[]
        for i,entry in enumerate(normalized['tags']):
            if entry is None or _is_blank_string(entry):
                warnings.append({'code':'normalized-empty-optional','path':f'/tags/{i}','message':f'Removed empty tag entry at /tags/{i}'})
                continue
            if isinstance(entry,str):
                folded=entry.casefold()
                if folded in seen_tags:
                    warnings.append({'code':'tag-duplicate-deduped','path':f'/tags/{i}','message':f'Removed duplicate tag after case folding at /tags/{i}'})
                    continue
                seen_tags.add(folded)
            next_tags.append(entry)
        if not next_tags:
            del normalized['tags']
            warnings.append({'code':'normalized-empty-optional','path':'/tags','message':'Removed empty optional field /tags'})
        else:
            normalized['tags']=next_tags

    if isinstance(normalized.get('organizer'),dict):
        strip_empty(normalized['organizer'],'/organizer',PARTY_OPTIONAL_FIELDS)
    if isinstance(normalized.get('publisher'),dict):
        strip_empty(normalized['publisher'],'/publisher',PARTY_OPTIONAL_FIELDS)
    if isinstance(normalized.get('co_organizers'),list):
        for i,party in enumerate(normalized['co_organizers']):
            if isinstance(party,dict):
                strip_empty(party,f'/co_organizers/{i}',PARTY_OPTIONAL_FIELDS)

    loc=normalized.get('location')
    if isinstance(loc,dict):
        phys=loc.get('physical')
        if isinstance(phys,dict):
            phys_fields=('status','name','id','url','address','coordinates','instructions') if phys.get('status')=='to_be_announced' else ('status','id','url','address','coordinates','instructions')
            strip_empty(phys,'/location/physical',phys_fields)
            addr=phys.get('address')
            if isinstance(addr,dict):
                strip_empty(addr,'/location/physical/address',ADDRESS_OPTIONAL_FIELDS)
                country=addr.get('country')
                if isinstance(country,str) and re.fullmatch(r'[a-zA-Z]{2}',country):
                    upper=country.upper()
                    if country!=upper and pycountry.countries.get(alpha_2=upper) is not None:
                        addr['country']=upper
                        warnings.append({'code':'normalized-country','path':'/location/physical/address/country','message':f'Normalized country code to uppercase {upper}'})
        virt=loc.get('virtual')
        if isinstance(virt,dict):
            strip_empty(virt,'/location/virtual',VIRTUAL_OPTIONAL_FIELDS)

    if isinstance(normalized.get('registration'),dict):
        strip_empty(normalized['registration'],'/registration',REGISTRATION_OPTIONAL_FIELDS)

    if isinstance(normalized.get('tickets'),list):
        for i,ticket in enumerate(normalized['tickets']):
            if not isinstance(ticket,dict):continue
            base=f'/tickets/{i}'
            strip_empty(ticket,base,TICKET_OPTIONAL_FIELDS)
            if isinstance(ticket.get('seller'),dict):
                strip_empty(ticket['seller'],f'{base}/seller',PARTY_OPTIONAL_FIELDS)
            price=ticket.get('price')
            if isinstance(price,dict):
                currency=price.get('currency')
                if isinstance(currency,str) and re.fullmatch(r'[a-zA-Z]{3}',currency):
                    upper=currency.upper()
                    if currency!=upper and pycountry.currencies.get(alpha_3=upper) is not None:
                        price['currency']=upper
                        warnings.append({'code':'normalized-currency','path':f'{base}/price/currency','message':f'Normalized currency code to uppercase {upper}'})

    if isinstance(normalized.get('image'),dict):
        strip_empty(normalized['image'],'/image',IMAGE_OPTIONAL_FIELDS)
    if isinstance(normalized.get('series'),dict):
        strip_empty(normalized['series'],'/series',SERIES_OPTIONAL_FIELDS)

    try:
        validate(normalized)
    except (Invalid,ValueError,TypeError) as e:
        return {'valid':False,'errors':[{'code':'invalid','path':'','message':str(e)}],'warnings':warnings}

    venue=normalized.get('location',{}).get('physical',{}).get('name')
    if isinstance(venue,str) and venue.strip().casefold() in PLACEHOLDER_VENUES:
        warnings.append({'code':'placeholder-venue','path':'/location/physical/name','message':'Use physical.status, not a placeholder venue'})
    if DATE_RE.fullmatch(normalized['starts_at']) and 'time_zone' not in normalized:
        warnings.append({'code':'missing-time-zone','path':'/time_zone','message':'Date-only event omits time_zone; consumers must apply conservative date bounds'})

    return {'valid':True,'event':normalized,'errors':[],'warnings':warnings}

def event_id(d):return d.get('id',d['url'])

def utc_string(value,local=False):
    # Validate before datetime conversion; preserve input precision up to microseconds.
    parse_stamp(value)
    v=dt.datetime.fromisoformat(value.replace('Z','+00:00')).astimezone(dt.timezone.utc)
    return v.isoformat().replace('+00:00','' if local else 'Z')

def schema_org(d):
    validate(d)
    notes=[]
    out={'@context':'https://schema.org','@type':'Event','@id':event_id(d),'url':d['url'],'name':d['title'],'startDate':d['starts_at']}
    for src,dst in [('ends_at','endDate'),('same_as','sameAs'),('previous_starts_at','previousStartDate')]:
        if src in d:out[dst]=copy.deepcopy(d[src])
    if 'description' in d or 'summary' in d:out['description']=d.get('description',d.get('summary'))
    statuses={'scheduled':'EventScheduled','postponed':'EventPostponed','rescheduled':'EventRescheduled','cancelled':'EventCancelled'}
    if d['status'] in statuses:out['eventStatus']='https://schema.org/'+statuses[d['status']]
    else:notes.append('completed has no exact Schema.org eventStatus mapping; omitted')
    modes={'physical':'OfflineEventAttendanceMode','virtual':'OnlineEventAttendanceMode','hybrid':'MixedEventAttendanceMode'}
    out['eventAttendanceMode']='https://schema.org/'+modes[d['location']['type']]
    # The source party has no kind field. Do not invent Person/Organization type.
    party=lambda p:{({'id':'@id','phone':'telephone'}.get(k,k)):v for k,v in p.items() if k in ('name','id','url','email','phone')}
    out['organizer']=[party(d['organizer']),*[party(p) for p in d['co_organizers']]] if d.get('co_organizers') else party(d['organizer'])
    loc=[]
    if 'physical' in d['location']:
        p=d['location']['physical']; place={'@type':'Place'}
        for k in ('name','url','instructions'):
            if k in p:place['description' if k=='instructions' else k]=p[k]
        if 'id' in p:place['@id']=p['id']
        if 'address' in p:
            fields={'street':'streetAddress','locality':'addressLocality','region':'addressRegion','postal_code':'postalCode','country':'addressCountry'}
            place['address']={'@type':'PostalAddress',**{fields[k]:v for k,v in p['address'].items() if k in fields}}
        if 'coordinates' in p:place['geo']={'@type':'GeoCoordinates',**{k:p['coordinates'][k] for k in ('latitude','longitude')}}
        if p.get('status','confirmed')!='confirmed':notes.append('Physical venue certainty not preserved structurally')
        loc.append(place)
    if 'virtual' in d['location']:
        v=d['location']['virtual']; item={'@type':'VirtualLocation'}
        if 'url' in v:item['url']=v['url']
        if 'platform' in v:item['name']=v['platform']
        if 'instructions' in v:item['description']=v['instructions']
        if v.get('status','confirmed')!='confirmed':notes.append('Virtual venue certainty not preserved structurally')
        if 'url' not in v:notes.append('Virtual location url omitted; VirtualLocation has no url')
        loc.append(item)
    out['location']=loc[0] if len(loc)==1 else loc
    if 'image' in d:out['image']=d['image']['url']
    if 'tags' in d:out['keywords']=d['tags']
    offers=[]
    avail={'available':'InStock','limited':'LimitedAvailability','sold_out':'SoldOut','unavailable':'OutOfStock'}
    for t in d.get('tickets',[]):
        offer={'@type':'Offer','identifier':t['id'],'name':t['name']}
        for k in ('description','url'):
            if k in t:offer[k]=t[k]
        if 'price' in t:offer.update(price=t['price']['amount'],priceCurrency=t['price']['currency'])
        if t.get('availability') in avail:offer['availability']='https://schema.org/'+avail[t['availability']]
        if 'seller' in t:offer['seller']=party(t['seller'])
        for a,b in [('sales_start','validFrom'),('sales_end','validThrough')]:
            if a in t:offer[b]=t[a]
        offers.append(offer)
    if offers:out['offers']=offers
    reg=d.get('registration',{})
    active=d['status'] not in ('cancelled','postponed','completed')
    if reg.get('url') and active and reg.get('status','unknown') not in ('closed','not_yet_open'):
        out['potentialAction']={'@type':'Action','identifier':'registration','name':{'open':'Register','waitlist':'Join waitlist'}.get(reg.get('status'),'View registration'),'target':reg['url']}
    if reg:notes.append('Registration required/state are not preserved as native structured fields; action is an adapter convention')
    if DATE_RE.fullmatch(d['starts_at']):notes.append('Date-only range retains unpublished hours; target display semantics may vary')
    if 'time_zone' in d:notes.append('Separate civil time_zone omitted; encoded dates/offsets retained')
    if 'status_note' in d:
        out['description']='\n\n'.join(filter(None,[out.get('description'),d['status_note']]))
    for k in ('publisher','series','extensions'):
        if k in d:notes.append(k+' omitted from structured mapping')
    notes.append('Source updated_at has no selected native Event mapping; omitted')
    notes.append('Party kind unspecified; no Person/Organization type inferred')
    if 'language' in d:notes.append('Document language is not assumed to be spoken event language; omitted')
    return out,notes

def jscalendar(d):
    validate(d)
    if DATE_RE.fullmatch(d['starts_at']):return None,['Declined: clock times unpublished; no invented midnight or all-day event']
    if d['status']=='postponed':return None,['Declined: postponed start is not active confirmed attendance']
    if 'ends_at' not in d:return None,['Declined: unknown end cannot be preserved by JSCalendar default zero duration']
    start=utc_string(d['starts_at'],local=True);updated=utc_string(d['updated_at'])
    out={'@type':'Event','uid':event_id(d),'title':d['title'],'start':start,'timeZone':'Etc/UTC','updated':updated,'status':'cancelled' if d['status']=='cancelled' else 'confirmed'}
    notes=[]
    seconds=parse_stamp(d['ends_at'])-parse_stamp(d['starts_at'])
    out['duration']='PT'+format(seconds,'f')+'S'
    description=[d.get('description',d.get('summary','')),'Organizer: '+d['organizer']['name']]
    if d.get('co_organizers'):
        description.append('Co-organizers: '+', '.join(p['name'] for p in d['co_organizers']))
    description.append('Source: '+d['url'])
    if 'status_note' in d:description.append(d['status_note'])
    if d['status'] in ('rescheduled','completed'):
        description.append('OpenAjang status: '+d['status']);notes.append('Lifecycle mapped to confirmed; original status preserved descriptively')
    links={'event':{'@type':'Link','href':d['url'],'title':'Event page'}}
    if 'url' in d['organizer']:links['organizer']={'@type':'Link','href':d['organizer']['url'],'title':d['organizer']['name']}
    for i,p in enumerate(d.get('co_organizers',[])):
        if 'url' in p:links['coOrganizer'+str(i)]={'@type':'Link','href':p['url'],'title':p['name']}
    if 'physical' in d['location']:
        p=d['location']['physical'];loc={'@type':'Location'}
        if 'name' in p:loc['name']=p['name']
        address=p.get('address',{})
        parts=[p.get('instructions',''),' '.join(str(address[k]) for k in ('street','locality','region','postal_code','country') if k in address)]
        if p.get('status','confirmed')!='confirmed':parts.append('Venue status: '+p['status']);notes.append('Venue certainty preserved descriptively only')
        if any(parts):loc['description']='\n'.join(filter(None,parts))
        if 'coordinates' in p:loc['coordinates']='geo:'+str(p['coordinates']['latitude'])+','+str(p['coordinates']['longitude'])
        out['locations']={'venue':loc}
    if 'virtual' in d['location']:
        v=d['location']['virtual']
        if 'url' in v:
            v_desc=['Public attendance/access-information page.']
            if v.get('status','confirmed')!='confirmed':v_desc.append('Virtual venue status: '+v['status'])
            if 'instructions' in v:v_desc.append(v['instructions'])
            out['virtualLocations']={'online':{'@type':'VirtualLocation','uri':v['url'],'name':v.get('platform','Online attendance'),'description':' '.join(v_desc)}}
        else:
            v_parts=[]
            if 'status' in v:v_parts.append('Status: '+v['status'])
            if 'platform' in v:v_parts.append('Platform: '+v['platform'])
            if 'instructions' in v:v_parts.append(v['instructions'])
            description.append('Virtual attendance: '+('. '.join(v_parts) if v_parts else 'to be announced'))
            notes.append('Virtual location omitted from virtualLocations because uri is absent; retained descriptively')
        if v.get('status','confirmed')!='confirmed':
            notes.append('Virtual venue certainty preserved descriptively only')
    reg=d.get('registration',{})
    if reg:
        description.append('Registration: '+reg.get('status','unknown')+'. '+reg.get('instructions',''))
        if reg.get('url') and d['status'] not in ('cancelled','postponed','completed') and reg.get('status','unknown') not in ('closed','not_yet_open'):
            links['registration']={'@type':'Link','href':reg['url'],'title':{'open':'Register','waitlist':'Join waitlist'}.get(reg.get('status'),'View registration')}
        notes.append('Registration semantics retained descriptively; link key is an adapter convention')
    for i,t in enumerate(d.get('tickets',[])):
        description.append(t['name']+': '+t.get('description','')+((' Price '+t['price']['amount']+' '+t['price']['currency']) if 'price' in t else ' Price not published.')+' Availability: '+t.get('availability','unknown'))
        if t.get('url') and d['status'] not in ('cancelled','postponed','completed') and t.get('availability','unknown') not in ('sold_out','unavailable'):
            links['ticket'+str(i)]={'@type':'Link','href':t['url'],'title':t['name']}
    if d.get('tickets'):notes.append('Ticket prices/availability/coverage have no native mapping here; descriptive text and links only; seller omitted')
    out['links']=links;out['description']='\n\n'.join(filter(None,description))
    notes.append('Organizer retained descriptively; no calendar ownership or invitation role inferred')
    for k in ('time_zone','previous_starts_at','publisher','series','extensions','image','tags','same_as','language'):
        if k in d:notes.append(k+' not preserved structurally')
    return out,notes

class _TemplateStripper(HTMLParser):
    """Removes inert template contents before passing HTML to html5lib.

    html5lib 1.1 does not implement the HTML5 template insertion mode and moves a
    head template into the body. This tokenizer pass only drops template elements
    and their contents; html5lib still owns HTML5 head and implicit-head parsing.
    """
    CDATA_CONTENT_ELEMENTS=('script','style','title','textarea','noscript','noembed','noframes','iframe','xmp')

    def __init__(self):
        super().__init__(convert_charrefs=False)
        self.parts=[]
        self.template_depth=0
    def handle_starttag(self,tag,attrs):
        raw=self.get_starttag_text()
        if tag=='template':
            self.template_depth+=1
            return
        if self.template_depth==0 and raw is not None:self.parts.append(raw)
    def handle_startendtag(self,tag,attrs):
        raw=self.get_starttag_text()
        if tag=='template':
            # HTML5 does not treat a self-closing slash as closing template.
            self.template_depth+=1
            return
        if self.template_depth==0 and raw is not None:self.parts.append(raw)
    def handle_endtag(self,tag):
        if tag=='template':
            if self.template_depth>0:self.template_depth-=1
            return
        if self.template_depth==0:self.parts.append('</'+tag+'>')
    def handle_data(self,data):
        if self.template_depth==0:self.parts.append(data)
    def handle_comment(self,data):
        if self.template_depth==0:self.parts.append('<!--'+data+'-->')
    def handle_decl(self,decl):
        if self.template_depth==0:self.parts.append('<!'+decl+'>')
    def handle_pi(self,data):
        if self.template_depth==0:self.parts.append('<?'+data+'>')
    def handle_entityref(self,name):
        if self.template_depth==0:self.parts.append('&'+name+';')
    def handle_charref(self,name):
        if self.template_depth==0:self.parts.append('&#'+name+';')
    def unknown_decl(self,data):
        if self.template_depth==0:self.parts.append('<!['+data+']>')

def _head_links(html):
    import html5lib
    stripper=_TemplateStripper();stripper.feed(html);stripper.close()
    document=html5lib.parse(''.join(stripper.parts),treebuilder='etree',namespaceHTMLElements=False,scripting=True)
    head=next((child for child in list(document) if getattr(child,'tag',None)=='head'),None)
    if head is None:return []
    return [dict(child.attrib) for child in list(head) if getattr(child,'tag',None)=='link']

class HeadLinks:
    def __init__(self):
        self._html=[]
        self.links=[]
    def feed(self,data):
        self._html.append(data)
        self.links=_head_links(''.join(self._html))
    def close(self):
        self.links=_head_links(''.join(self._html))

def remove_dots(path):
    inp=path;out=''
    while inp:
        if inp.startswith('../'):inp=inp[3:]
        elif inp.startswith('./'):inp=inp[2:]
        elif inp.startswith('/./'):inp=inp[2:]
        elif inp=='/.':inp='/'
        elif inp.startswith('/../'):inp=inp[3:];out=out.rsplit('/',1)[0]
        elif inp=='/..':inp='/';out=out.rsplit('/',1)[0]
        elif inp in ('.','..'):inp=''
        else:
            cut=inp.find('/',1 if inp.startswith('/') else 0)
            if cut<0:out+=inp;inp=''
            else:out+=inp[:cut];inp=inp[cut:]
    return out

def normalize_dot_escapes(path):
    parts=[]
    for segment in path.split('/'):
        key=segment.lower()
        if key=='%2e':parts.append('.')
        elif key in ('.%2e','%2e.','%2e%2e'):parts.append('..')
        else:parts.append(segment)
    return '/'.join(parts)

def normalize_url(url):
    if not url_ok(url):raise Invalid('Invalid discovery URL')
    p=urlsplit(url);host=p.hostname.lower();host='['+host+']' if ':' in host else host
    port=p.port
    if port and not (p.scheme.lower()=='https' and port==443 or p.scheme.lower()=='http' and port==80):host+=':'+str(port)
    return urlunsplit((p.scheme.lower(),host,remove_dots(normalize_dot_escapes(p.path)) or '/',p.query,''))

DISCOVERY_REFERENCE_RE=re.compile(r"^(?:[A-Za-z0-9\-._~:/?#\[\]@!$&'()*+,;=]|%[0-9A-Fa-f]{2})+$")
DISCOVERY_AUTHORITY_RE=re.compile(r'^(?:[A-Za-z][A-Za-z0-9+.-]*:)?//([^/?#]*)')
DISCOVERY_SCHEME_RE=re.compile(r'^([A-Za-z][A-Za-z0-9+.-]*):')

def discovery_reference_issue(raw):
    if not isinstance(raw,str) or not raw:return 'malformed'
    if raw.startswith('///'):return 'malformed'
    authority=DISCOVERY_AUTHORITY_RE.match(raw)
    if authority and '@' in authority.group(1):return 'credentials'
    if not DISCOVERY_REFERENCE_RE.fullmatch(raw):return 'malformed'
    if re.search(r'[\[\]]',raw[authority.end() if authority else 0:]):return 'malformed'
    scheme=DISCOVERY_SCHEME_RE.match(raw)
    if scheme:
        name=scheme.group(1).lower()
        if name not in ('http','https'):return 'scheme'
        if not re.match(r'^https?://[^/?#]',raw,re.I):return 'malformed'
    return None

def _discovery_error(raw,issue):
    if issue=='credentials':raise Invalid('Discovery URL credentials are forbidden')
    if issue=='scheme':raise Invalid('Invalid discovery URL scheme')
    raise Invalid('Invalid discovery URL')

def resolve_discovery_reference(href,final_url):
    issue=discovery_reference_issue(href)
    if issue:_discovery_error(href,issue)
    resolved=urljoin(final_url,href)
    issue=discovery_url_issue(resolved)
    if issue:_discovery_error(resolved,issue)
    return resolved

def discovery_url_issue(raw):
    issue=discovery_reference_issue(raw)
    if issue:return issue
    if not DISCOVERY_SCHEME_RE.match(raw):return 'malformed'
    if not url_ok(raw):return 'malformed'
    return None

def discover(html,final_url):
    if len(html.encode('utf-8'))>1048576:raise Invalid('HTML discovery input exceeds local 1 MiB bound')
    final_issue=discovery_url_issue(final_url)
    if final_issue:_discovery_error(final_url,final_issue)
    normalize_url(final_url)  # validate final HTML URL with the shared discovery URL rules
    candidates=set()
    for a in _head_links(html):
        rel=(a.get('rel') or '').lower().split()
        media=(a.get('type') or '').split(';')[0].strip().lower()
        href=a.get('href')
        if 'alternate' in rel and media==MEDIA and href:
            candidates.add(normalize_url(resolve_discovery_reference(href,final_url)))
    if len(candidates)>1:raise Invalid('Ambiguous OpenAjang links')
    return next(iter(candidates),None)

def refresh_decision(code,old,new=None,source_continuity=True):
    if code==304:return 'retain'
    if code==200:
        try:validate(new)
        except (Invalid,TypeError):return 'retain-invalid'
        if event_id(old)!=event_id(new):return 'identity-conflict'
        return 'replace' if source_continuity else 'unverified-source-conflict'
    if code==404:return 'rediscover-before-removal'
    if code==410:return 'document-removed-not-cancelled'
    return 'retain-and-backoff'

def registration_action(d):
    """Core lifecycle/state policy only; caller separately evaluates pastness/freshness."""
    if d['status'] in ('cancelled','postponed','completed'):return None
    reg=d.get('registration',{})
    if not reg.get('url') or reg.get('status','unknown') in ('closed','not_yet_open'):return None
    return {'label':{'open':'Register','waitlist':'Join waitlist'}.get(reg.get('status'),'View registration'),'url':reg['url']}

def generate():
    folder=ROOT/'generated';folder.mkdir(exist_ok=True)
    diagnostics={}
    for path in sorted((ROOT/'examples').glob('*.openajang.json')):
        d=validate(loads(path.read_text()));stem=path.name.removesuffix('.openajang.json')
        s,snotes=schema_org(d);j,jnotes=jscalendar(d)
        (folder/(stem+'.schemaorg.json')).write_text(json.dumps(s,ensure_ascii=False,indent=2)+'\n')
        jp=folder/(stem+'.jscalendar.json')
        if j is None:jp.unlink(missing_ok=True)
        else:jp.write_text(json.dumps(j,ensure_ascii=False,indent=2)+'\n')
        diagnostics[stem]={'schema_org':{'generated':True,'diagnostics':snotes},'jscalendar':{'generated':j is not None,'diagnostics':jnotes}}
    (folder/'conversion-diagnostics.json').write_text(json.dumps(diagnostics,indent=2)+'\n')
    print(json.dumps({'validated_examples':len(diagnostics),'schema_org_outputs':len(diagnostics),'jscalendar_outputs':sum(x['jscalendar']['generated'] for x in diagnostics.values())}))

def main():
    p=argparse.ArgumentParser();p.add_argument('command',choices=['validate','generate']);p.add_argument('files',nargs='*');a=p.parse_args()
    if a.command=='generate':generate();return
    failed=False
    for name in a.files:
        try:validate(loads(Path(name).read_text(encoding='utf-8')));print('PASS '+name)
        except (Invalid,ValueError,UnicodeError) as e:failed=True;print('FAIL '+name+': '+str(e),file=sys.stderr)
    if not a.files:p.error('validate requires one or more files')
    if failed:sys.exit(1)
if __name__=='__main__':main()
