# Rink ERP

An independent ERP portfolio project for a fictional hockey equipment distributor. It follows a purchase receipt and a sales shipment from order entry through inventory and accounting, with a REST API and XML order ingestion.

[![SQL Server integration](https://github.com/robcorbisiero/rink-erp/actions/workflows/ci.yml/badge.svg)](https://github.com/robcorbisiero/rink-erp/actions/workflows/ci.yml)

**[Try the live demo](https://rink-erp.vercel.app/)**

**Review the project:** [Engineering case study](docs/case-study.md) · [Application endpoints](Program.cs) · [SQL Server tests](smoke.py)

The Vercel build serves an interactive browser demo from `wwwroot`. Its fictional records stay in the visitor’s browser and can be reset from the page. Run locally for the .NET API, SQL Server persistence and JSON/XML integration.

## Run locally

Requires .NET 10 and SQL Server 2022. Docker Compose can start a local Developer edition database on x86-64 Linux or a compatible Docker host. SQL Server Linux containers are supported on x86-64 hosts. On Apple Silicon, use an accessible x86-64 SQL Server host, such as a local lab server, and set the connection string to that host. Review the SQL Server Developer edition license before starting the container.

1. Create an ignored .env file with ERP_DB_PASSWORD set to a strong local password, then run `docker compose up -d db`. Skip the container if you have a SQL Server instance.
2. Set `ConnectionStrings__ERP` to `Server=127.0.0.1,1433;Database=RinkErp;User ID=sa;Password=YOUR_LOCAL_PASSWORD;TrustServerCertificate=true` for the local demo. For an external server use its host and a trusted TLS certificate.
3. Once SQL Server is ready, run `dotnet run -- --migrate` from the repository root. The setup login needs CREATE DATABASE and schema privileges.
4. Run `dotnet run -- --urls http://127.0.0.1:5080` and open http://127.0.0.1:5080.

This is a single-operator local demo with fictional data and no application login. Use localhost. The setup retains database data in a named volume. Use a fresh dedicated database to run smoke.py.

## Five-minute demonstration

1. Make a purchase for five skates at CAD 100 each. Receive it. Inventory rises to five units and CAD 500. The journal debits Inventory and credits Accounts Payable.
2. Create a sale for six skates and try to ship it. It stays open, inventory remains five, and the journal stays unchanged.
3. Import a sale for two skates at CAD 150 each through the XML integration. Retry the import using the same external ID and show that only one order exists.
4. Ship the sale. Inventory falls to three and CAD 300. The journal records CAD 300 in sales and CAD 200 in cost of goods sold. Show that trial-balance debits equal credits.
5. Explain how stored procedures serialize the inventory update, how external IDs make retries safe, and how CI tests the same flow against SQL Server.

Example XML for step 3:

```xml
<order>
  <externalId>de5832c3-bbbf-46a0-a69f-bd22e20686ae</externalId>
  <kind>sale</kind>
  <sku>SKATE-01</sku>
  <partner>Demo distributor</partner>
  <quantity>2</quantity>
  <unitPrice>150</unitPrice>
</order>
```

Save as sale.xml and post with `curl -H 'Content-Type: application/xml' --data-binary @sale.xml http://127.0.0.1:5080/api/integrations/orders/xml`. The equivalent JSON endpoint is POST /api/orders. Posting an order uses POST /api/orders/{id}/post. Both order import formats use the same validation and database transaction.

## How this maps to CCM’s posting

| Posting area | Project evidence |
| --- | --- |
| C#/.NET and SQL Server | ASP.NET Core API, parameterized calls to SQL Server stored procedures, database constraints and reporting views |
| Sales, purchasing, inventory, distribution, accounting | Order entry, receipt, outbound shipment, weighted-average inventory costing and balanced journal |
| REST, JSON and XML integration | Two order ingestion formats, validation, duplicate retry protection and conflicting request detection |
| Epicor Functions and BPM concepts | Order posting procedure and transactional business rules. An Epicor implementation would use the supported business objects and service methods to retain Epicor’s native accounting and validation. |
| BAQ, dashboard and reporting concepts | SQL reporting views and an inventory, orders and trial-balance dashboard. Epicor BAQs and SSRS reports require their own tooling and implementation. |
| Test-to-production and application support | SQL Server CI workflow, deployment notes and failure scenarios below |

This portfolio project uses a custom SQL Server database. It does not run on Epicor Kinetic, implement Epicor customizations, or constitute professional ERP experience. Scope excludes invoicing and payments, taxes, multi-warehouse allocation, partial fulfillment, audit identities and production access control.

## Release and support notes

Run the GitHub Actions workflow on the candidate commit and validate with fictional data in a separate test database. Before a production rollout, provision authenticated roles and least-privilege database access, add versioned migrations and backups, and test restore and reconciliation. Use a separately reviewed deployment with an approved recovery point. Document schema version and reconcile inventory valuation and the trial balance after deployment.

- **Insufficient inventory (409):** check SKU, current on-hand quantity and whether the supplier receipt has posted. Retry shipping the existing order after replenishment. An unsuccessful shipment leaves the order open.
- **Duplicate order submission:** retry with the original external ID and identical payload. A changed payload with the same ID returns 409. Compare the upstream record with the existing order before starting another.
- **Posting interrupted:** check order status, inventory and journal before retrying. Posting an already posted order succeeds without creating extra journal entries.
