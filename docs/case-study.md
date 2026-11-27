# Posting a purchase and sale

Rink ERP is a portfolio project for a fictional hockey-equipment distributor. The operator receives stock from a supplier, then ships it against an order. Both actions update inventory and accounting together.

| Problem | Decision | Evidence |
| --- | --- | --- |
| A shipment could exceed stock | Lock the order and SKU, then validate inventory before posting | [Stored procedures](../sql/schema.sql) and [integration checks](../smoke.py) |
| An upstream integration could retry after a timeout | Use an external order ID with a unique constraint. Identical retries return the existing order. Conflicting retries get HTTP 409. | [REST and XML handlers](../Program.cs) |
| An accounting entry could be missing after a partial write | Update stock, journal and order state in a single SQL transaction. The journal stores a debit and credit account for each amount. | [Posting procedure and reporting views](../sql/schema.sql) |

## Show the workflow

Receive five skates at CAD 100. Try shipping six and confirm the order stays open. Ship two at CAD 150. Show three units and CAD 300 in remaining inventory, CAD 300 in revenue and CAD 200 in cost of goods sold. The trial balance shows equal debits and credits.

## Two ways to review

The hosted browser demo stores fictional records locally per browser. It models order posting and reporting without a shared database. The .NET server uses SQL Server and exercises the REST/JSON and XML integration paths. The [SQL Server CI workflow](../.github/workflows/ci.yml) runs against a fresh SQL Server database.
