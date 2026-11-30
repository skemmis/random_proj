# Generates layouts/default.json: a first rough draft of the house, guessed
# from the listing photos. Refine it in the editor; this script is only the
# starting point and isn't needed after that.
import json, math

walls, ops, items, rooms = [], [], [], []

def W(id, pts, level=0, h=2.8, t=0.15, closed=False):
    """Chain of walls through pts. Returns list of ids."""
    ids = []
    seq = pts + ([pts[0]] if closed else [])
    for i in range(len(seq) - 1):
        (x1, y1), (x2, y2) = seq[i], seq[i + 1]
        wid = f"{id}{i}" if len(seq) > 2 else id
        walls.append(dict(id=wid, x1=x1, y1=y1, x2=x2, y2=y2, thickness=t, height=h, color="#f4efe6", level=level))
        ids.append(wid)
    return ids

def O(wid, at, kind, width, **kw):
    """Opening centered at world point `at` projected onto wall wid."""
    w = next(w for w in walls if w["id"] == wid)
    dx, dy = w["x2"] - w["x1"], w["y2"] - w["y1"]
    L2 = dx * dx + dy * dy
    t = ((at[0] - w["x1"]) * dx + (at[1] - w["y1"]) * dy) / L2
    d = dict(id=f"o{len(ops)}", wallId=wid, kind=kind, t=round(t, 4), width=width)
    d.update(kw)
    ops.append(d)

def I(type, x, y, rot=0, level=0, **kw):
    d = dict(id=f"i{len(items)}_{type}", type=type, x=x, y=y, rot=rot, level=level)
    d.update(kw)
    items.append(d)

def R(name, floor, pts, level=0):
    rooms.append(dict(id=f"r{len(rooms)}", name=name, floor=floor, level=level, points=pts))

# ---------------- ground floor ----------------
ext = W("ext", [(0, 1), (8, 1), (8, 0), (23, 0), (23, 6.5), (26, 6.5), (26, 13), (8, 13), (8, 10), (0, 10)], t=0.22, closed=True)
# ext0 (0,1)-(8,1) living north; ext2 (8,0)-(23,0) front; ext3 kitchen east; ext5 family east
# ext6 (26,13)-(8,13) back; ext7 (8,13)-(8,10); ext8 (8,10)-(0,10) living south; ext9 (0,10)-(0,1) living west
W("liv_e", [(8, 1), (8, 10)])
W("off_n", [(8, 7.5), (12, 7.5)])
W("off_e", [(12, 7.5), (12, 13)])
W("din_s", [(12, 5.5), (16, 5.5)])
W("din_e", [(16, 0), (16, 6.5)])
W("hall_e", [(16, 6.5), (16, 13)])
W("pwd_n", [(12, 9.8), (14.4, 9.8)])
W("pwd_e", [(14.4, 9.8), (14.4, 13)])
W("fam_w", [(19.5, 6.5), (19.5, 13)])

O("ext2", (10, 0), "door", 1.1)                                   # front door
O("ext2", (14, 0), "window", 2.6, sill=0.35, height=2.3)          # tall dining windows
O("ext2", (19.5, 0), "window", 2.6)                               # kitchen sink window
O("ext3", (23, 3.2), "window", 1.6)
O("ext0", (4.5, 1), "window", 2.8, sill=0.6, height=1.6)           # living front window
O("ext9", (0, 3), "window", 1.0)
O("ext9", (0, 8), "window", 1.0)
O("ext8", (4, 10), "door", 3.6, height=2.4)                       # folding doors to the pergola deck
O("liv_e", (8, 4), "door", 2.6, height=2.6)                       # arch from the entry
O("off_n", (10.5, 7.5), "door", 0.9)
O("ext6", (10, 13), "window", 1.8)
O("ext7", (8, 11.5), "window", 1.0)
O("din_s", (13.4, 5.5), "door", 1.6, height=2.4)
O("din_e", (16, 3.2), "door", 3.4, height=2.4)                    # dining opens to kitchen
O("hall_e", (16, 8.2), "door", 1.4, height=2.4)
O("pwd_n", (13.2, 9.8), "door", 0.8)
O("fam_w", (19.5, 8.2), "door", 2.2, height=2.4)
O("ext6", (17.8, 13), "window", 1.8)                              # breakfast nook, looks at pool
O("ext6", (22.6, 13), "door", 3.2, height=2.4)                    # family room folding doors
O("ext5", (26, 8.5), "window", 1.2)
O("ext5", (26, 11.5), "window", 1.2)
O("ext6", (15.2, 13), "door", 1.0)                                # back door from hall

R("Living room", "wood", [[0, 1], [8, 1], [8, 10], [0, 10]])
R("Entry & stairs", "wood", [[8, 0], [12, 0], [12, 7.5], [8, 7.5]])
R("Dining room", "wood", [[12, 0], [16, 0], [16, 5.5], [12, 5.5]])
R("Office", "wood", [[8, 7.5], [12, 7.5], [12, 13], [8, 13]])
R("Hall", "wood", [[12, 5.5], [16, 5.5], [16, 13], [14.4, 13], [14.4, 9.8], [12, 9.8]])
R("Powder room", "tile", [[12, 9.8], [14.4, 9.8], [14.4, 13], [12, 13]])
R("Kitchen", "wood", [[16, 0], [23, 0], [23, 6.5], [16, 6.5]])
R("Breakfast nook", "wood", [[16, 6.5], [19.5, 6.5], [19.5, 13], [16, 13]])
R("Family room", "wood", [[19.5, 6.5], [26, 6.5], [26, 13], [19.5, 13]])

# living
I("fireplace", 0.35, 5.5, 90)
I("rug", 3.6, 5.5, 90, w=3.0, d=2.0, color="#e9e2d2")
I("sofa", 6.4, 5.5, 270, color="#1d1d1f", label="Leather sofa")
I("coffee_table", 3.7, 5.5, 90, color="#b9d6dd", label="Glass table")
I("armchair", 3.4, 3.3, 180, color="#151515", label="Barcelona chair")
I("armchair", 3.4, 7.7, 0, color="#151515", label="Barcelona chair")
I("plant", 7.4, 9.4)
# entry
I("stairs", 11.4, 3.65, 180, w=1.1, d=4.4)
I("bench", 8.4, 5.6, 90, color="#3a2a20")
I("plant", 9.0, 0.6)
# dining
I("dining_table", 14.0, 2.8, 0, w=2.2, d=1.2, color="#9a5a35", label="Oval table")
for cx, cy, r in [(13.3, 1.8, 180), (14.7, 1.8, 180), (13.3, 3.8, 0), (14.7, 3.8, 0), (12.5, 2.8, 90), (15.5, 2.8, 270)]:
    I("chair", cx, cy, r, color="#9a5a35")
# office
I("desk", 8.5, 10.6, 270, color="#f2f2f2", label="Desk", action="work")
I("dining_table", 10.3, 12.4, 0, w=1.8, d=0.7, color="#7a4a2a", label="Wood desk", action="work")
I("bookshelf", 11.75, 9.0, 270)
# powder
I("toilet", 13.0, 12.5, 180)
I("sink", 13.9, 10.15, 0, w=0.6, d=0.45)
# kitchen
I("counter", 19.5, 0.42, 0, w=4.4, label="Counter + sink")
I("fridge", 22.4, 0.5, 0, label="Fridge")
I("counter", 16.45, 0.42, 0, w=0.9, label="Ovens", h=2.1, color="#c9a46b")
I("island", 19.5, 3.3, 0, w=2.8, d=1.1, color="#c9a46b", label="Island + cooktop")
I("supplement_shelf", 22.7, 5.0, 270, label="The Stack")
# breakfast nook
I("dining_table", 17.75, 11.0, 0, w=1.3, d=1.3, color="#bfe0dc", label="Glass table")
for cx, cy, r in [(17.4, 10.1, 180), (18.1, 10.1, 180), (17.4, 11.9, 0), (18.1, 11.9, 0)]:
    I("chair", cx, cy, r, color="#1b1b1b")
# family
I("fireplace", 25.65, 9.8, 270, color="#7a3e2e")
I("rug", 22.8, 9.8, 0, w=3.4, d=2.6, color="#c43a2a")
I("sofa", 22.6, 7.25, 180, color="#8a5a35", label="Leather sofa")
I("coffee_table", 22.6, 9.2, 0, color="#c8dde0")
I("armchair", 24.3, 10.6, 270, color="#8a5a35")
I("armchair", 21.0, 11.0, 90, color="#3a3a3a")

# ---------------- upstairs ----------------
up = W("up", [(8, 0), (16, 0), (16, 13), (8, 13)], level=1, h=2.7, t=0.2, closed=True)
# up0 north, up1 east, up2 south (16,13)-(8,13), up3 west (8,13)-(8,0)
W("up_hall", [(8, 7.5), (16, 7.5)], level=1, h=2.7)
W("up_split", [(13, 7.5), (13, 13)], level=1, h=2.7)
W("up_bath", [(13, 10.2), (16, 10.2)], level=1, h=2.7)
O("up0", (14, 0), "window", 2.6, sill=0, height=2.1)
O("up0", (10, 0), "window", 1.6)
O("up_hall", (10.5, 7.5), "door", 1.6, height=2.3)                # double doors to primary
O("up_hall", (14.5, 7.5), "door", 0.85)
O("up_split", (13, 11.6), "door", 0.85)
O("up2", (9.5, 13), "window", 1.0)
O("up2", (11.6, 13), "window", 1.0)
O("up2", (14.5, 13), "window", 1.8)
O("up3", (8, 10.2), "window", 1.4)
O("up1", (16, 8.8), "window", 0.9)

R("Landing / bridge", "wood", [[8, 5.5], [16, 5.5], [16, 7.5], [8, 7.5]], level=1)
R("Primary bedroom", "carpet", [[8, 7.5], [13, 7.5], [13, 13], [8, 13]], level=1)
R("Primary bath", "tile", [[13, 7.5], [16, 7.5], [16, 10.2], [13, 10.2]], level=1)
R("Guest bedroom", "carpet", [[13, 10.2], [16, 10.2], [16, 13], [13, 13]], level=1)

I("railing", 9.42, 5.55, 0, level=1, w=2.84)
I("railing", 13.98, 5.55, 0, level=1, w=4.04)
I("bed", 10.5, 11.8, 0, level=1, color="#f6f3ee", label="Platform bed")
I("nightstand", 9.35, 12.65, 0, level=1, color="#a0623a")
I("nightstand", 11.65, 12.65, 0, level=1, color="#a0623a")
I("bookshelf", 12.75, 9.0, 270, level=1, h=0.9, color="#a0623a", label="Low shelf")
I("armchair", 8.6, 8.3, 135, level=1, color="#1d1d1d")
I("shower", 15.45, 8.05, 0, level=1)
I("bathtub", 14.4, 9.72, 0, level=1)
I("sink", 13.5, 8.6, 90, level=1, w=1.2, d=0.5)
I("bed", 14.5, 11.95, 0, level=1, w=1.4, d=2.0, color="#e7f0ff", label="Guest bed")

# ---------------- outside ----------------
R("Pergola deck", "deck", [[0, 10], [9.5, 10], [9.5, 15.5], [0, 15.5]])
I("pergola", 4.75, 12.75, 0, w=9.3, d=5.4)
I("sofa", 2.6, 12.0, 0, color="#6d655c", label="Outdoor sofa")
I("armchair", 5.0, 13.2, 270, color="#6d655c")
I("coffee_table", 2.6, 13.3, 0, color="#8b8b8b")
I("stone_wall", 3.0, 15.7, 0, w=6.0, h=0.7)
I("stone_wall", 9.7, 12.4, 90, w=5.0, h=0.7)

R("Pool deck", "pavers", [[9.5, 13], [32, 13], [32, 30], [9.5, 30]])
R("Pool", "pool", [[14, 19], [26, 19], [26, 24.5], [14, 24.5]])
I("outdoor_table", 12.6, 16.6, 0, color="#cfc6b3")
I("outdoor_table", 17.2, 16.6, 0, color="#cfc6b3")
I("cold_plunge", 28.8, 16.4, 0, label="The Plunge")
I("lounge_chair", 16.5, 27.0, 180)
I("lounge_chair", 17.6, 27.0, 180)
I("lounge_chair", 24.5, 27.0, 180)
I("grill", 25.5, 14.2, 0)

R("Fire pit", "gravel", [[1.5, 21], [9.5, 21], [9.5, 29], [1.5, 29]])
I("firepit", 5.5, 25.0, 0)
I("adirondack", 5.5, 22.9, 180)
I("adirondack", 3.5, 26.2, 60)
I("adirondack", 7.5, 26.2, 300)
I("boulder", 4.0, 23.6, 20)
I("boulder", 7.2, 23.8, -15, w=0.8, d=0.7)
I("stone_wall", 1.3, 25.0, 90, w=8.0, h=0.8)

R("Lawn", "grass", [[32, 18], [40, 18], [40, 30], [32, 30]])
R("Garden path", "gravel", [[31, 31], [36, 31], [36, 43], [31, 43]])
for y in (33, 36.5, 40):
    I("garden_bed", 33.5, y, 90, w=1.2, d=2.6)

R("Driveway", "concrete", [[23, -11], [31, -11], [31, -0.5], [23, -0.5]])
R("Front walk", "pavers", [[9.3, -12], [10.7, -12], [10.7, 0], [9.3, 0]])
I("car", 27.0, -5.5, 0, label="The Getaway Car")

for x, y in [(-4, 4), (-3, 18), (37, 8), (4, -9), (18, -10), (21, 36), (-2, 31), (42, 24)]:
    I("tree", x, y, 0)
for x, y, w, r in [(3, -3, 4, 0), (16, -3.5, 5, 0), (34, 14, 4, 90), (-1.5, 13, 3, 90), (28, 32, 4, 0)]:
    I("hedge", x, y, r, w=w)
for x, y in [(6.5, -1.6), (13.5, -1.2), (19.5, -2.0), (30.5, 14.5), (11.2, 29.5)]:
    I("boulder", x, y, 30)

layout = dict(
    version=1,
    meta=dict(houseName="The Compound", hero="The Homie", units="ft", levelHeight=3.0,
              levels=["Ground floor", "Upstairs"]),
    spawn=dict(x=10, y=-6, rot=180),
    rooms=rooms, walls=walls, openings=ops, items=items,
)
import os
out = os.path.join(os.path.dirname(__file__), "..", "layouts", "default.json")
json.dump(layout, open(out, "w"), indent=1)
print(len(rooms), "rooms", len(walls), "walls", len(ops), "openings", len(items), "items")
