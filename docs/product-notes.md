weather


# Dash
search | me | pin | units
temp, (high low) like, summary
8h projection
7d projection

date time
location
lat/long, elevation
chance of precip, amount
humidity, wind, pressure, dew, visibility, UV, air quality (allergens)
sun/moon rise/set
moon phase
last update, data source
livecam screen grab - local traffic cam?
weather gif




# Location
saved location: stored preference - add a pin, cache localstorage
Weather for CITY, not you?: IP geolocation (approx. city-level), also use JS timezone & language
Target: browser geo api (exact)
search: user-entry (typing)

resolution picker
- different APIs
40km
25km
11km
4-5km
1-3km
.25km

Grid of cells

take average of a highlighted grid


multi-API aggregate
Optimistic loading
instant - low-res cached data, render immediately
async - fetch high res, silently update UI on arrival

Redundancy
Best-of-breed data type
confidence scoring



# Sharing
what3words

density map based on pop (increase res where density is higher)
resolution map for what3words
lookup for top 10k cities, local


wxr.fm///limit.broom.crew

wxr.fm/charlotte-nc             # city slug (most common)
wxr.fm/w/limit.broom.crew       # what3words share link
wxr.fm/35.2271,-80.8431         # raw coords fallback


geohash
wxr.fm/dnjh    # ~40km metro, 4 chars
wxr.fm/dnjhj    # ~5km city-level, 5 chars
wxr.fm/dnjhjk   # ~1km neighborhood, 6 chars

canonical -geohash
alt - airport, zip, city-state
wxr.fm/CLT          → resolves → wxr.fm/dnjh
wxr.fm/28202        → resolves → wxr.fm/dnjhj
wxr.fm/charlotte    → resolves → wxr.fm/dnjh

function detectFormat(input) {
  if (/^[A-Z]{3,4}$/.test(input))        return 'airport'
  if (/^[0-9]{5}$/.test(input))          return 'zip'
  if (/^[0-9a-z]{4,6}$/.test(input))     return 'geohash'
  if (/^[a-z-]+$/.test(input))           return 'slug'
}




# UX - decision based, context-aware
Direct visit → show full current + hourly
Shared link → show a snapshot card optimized for "someone sent me this to make a point about the weather"
Return visitor → lead with what changed since their last visit - THE DELTA

IMPLICIT
- current temp, feels like, one-liner conditions summary, precip in next hour yes/no/when
REST - gradient???
Next 6-8h, high/low, notable events
HORIZON
5-7d outlook, minimal


# Niches
subdomains
uav.wxr
farm
fire
surf
sail
trail
shot
build
grid
star


# UAV
# Current location snapshot
uav.wxr.fm/dnjhjk

# Location + altitude
uav.wxr.fm/dnjhjk/400ft

# Location + altitude + window
uav.wxr.fm/dnjhjk/400ft/1430-1530

# Stored flight path + altitude + window
uav.wxr.fm/path/x7k2m/400ft/1430-1530

# Stored path with altitude profile baked in
uav.wxr.fm/path/x7k2m/1430-1530





# Short URL
Opaque Token - sdafiIW3d
ShortID - sd4fW
Word-based cloud-fast-north



# Rich profile
wxr.fm/@user
🌦️.fm/@user
Good uses:
Press and publicity — "yes we own 🌦️.fm" is a great story
Social media bio link where the emoji renders correctly
Redirect alias — 🌦️.fm just forwards to wxr.fm
Marketing campaigns where the audience is on mobile Safari
Conference slide or billboard where it's purely visual

# Alert loop + favicon ideas
(moved from the comment block in the old keyed dashboard prototype)

local alerts, lightning strike, tornado warning, earthquake, fire, etc.
satellite, alerts, maps, planes, etc.

every 60s:
  check alerts
  check lightning radius
  check earthquakes
  fallback → weather
  update favicon

Enhancements
- Blinking favicon during lightning ⚡
- Red favicon background for emergencies
- Animated frames for storms
- User-set radius (10km / 50km / 100km)

Name ideas considered: skicon, skycon, weatherornot, alerticon, nearme, disasticon,
pws, myweather, weather.me, myweather.app, 4cast.ing, weather.live,
wxr.fm, ⛅️.fm (xn--68h.fm), 🌦️.fm (xn--jh8h.fm)
