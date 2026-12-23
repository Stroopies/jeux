import sys,re
sys.path.insert(0,'scripts')
import fetch_switch as f
p=f.wiki(["Mario Kart 8 Deluxe"],50,prop="revisions",rvprop="content",rvslots="main")
b=p["Mario Kart 8 Deluxe"]["revisions"][0]["slots"]["main"]["content"]
print("Jeux adultes…")
for m in re.finditer(r"metacritic|92/100|Video game reviews",b,re.I): print("CTX",m.start(),repr(b[max(0,m.start()-120):m.start()+160]))
