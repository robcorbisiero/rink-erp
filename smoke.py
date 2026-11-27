"""Run against a fresh, isolated Rink ERP database."""
import json
from concurrent.futures import ThreadPoolExecutor
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from uuid import uuid4

BASE = "http://127.0.0.1:5080/api/"

def call(path, data=None, *, post=False, status=200, xml=False):
    payload = None if data is None else data.encode() if xml else json.dumps(data).encode()
    headers = {"Content-Type": "application/xml" if xml else "application/json"}
    req = Request(BASE + path, payload, headers, method="POST" if post or data is not None else "GET")
    try:
        with urlopen(req, timeout=15) as response:
            assert response.status == status, (path, response.status, status)
            body = response.read()
            return json.loads(body) if body else None
    except HTTPError as exc:
        assert exc.code == status, (path, exc.code, status)
        return None

purchase = dict(externalId=str(uuid4()), kind="purchase", sku="SKATE-01",
                partner="Demo supplier", quantity=5, unitPrice=100)
po = call("orders", purchase)["id"]
assert call("orders", purchase)["id"] == po
call("orders", dict(purchase, quantity=6), status=409)
call("orders", dict(purchase, externalId=str(uuid4()), sku="MISSING"), status=400)

def post_order(order_id, status=204):
    return call(f"orders/{order_id}/post", post=True, status=status)

with ThreadPoolExecutor(max_workers=2) as executor:
    list(executor.map(post_order, [po, po]))

sale = dict(purchase, externalId=str(uuid4()), kind="sale",
            partner="Demo customer", quantity=6, unitPrice=150)
so = call("orders", sale)["id"]
post_order(so, 409)
assert next(x for x in call("orders") if x["Id"] == so)["State"] == "open"
assert len(call("ledger")) == 1

xml = f"""<order><externalId>{uuid4()}</externalId><kind>sale</kind><sku>SKATE-01</sku>
<partner>Demo distributor</partner><quantity>2</quantity><unitPrice>150</unitPrice></order>"""
so_xml = call("integrations/orders/xml", xml, xml=True)["id"]
assert call("integrations/orders/xml", xml, xml=True)["id"] == so_xml
call("integrations/orders/xml", "<!DOCTYPE order><order/>", xml=True, status=400)
post_order(so_xml)
stock = next(x for x in call("inventory") if x["Sku"] == "SKATE-01")
assert (stock["OnHand"], stock["InventoryValue"]) == (3, 300)
ledger = call("ledger")
assert len(ledger) == 3 and sum(x["Amount"] for x in ledger) == 1000
balance = call("trial-balance")
assert sum(x["Debit"] for x in balance) == sum(x["Credit"] for x in balance) == 1000
print("Purchase, shipping, ledger, concurrency and integration checks passed.")
