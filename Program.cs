using System.Data;
using System.Xml;
using Microsoft.Data.SqlClient;

var builder = WebApplication.CreateBuilder(args);
var connectionString = builder.Configuration.GetConnectionString("ERP")
    ?? throw new InvalidOperationException("Set ConnectionStrings__ERP.");
var app = builder.Build();

if (args.Contains("--migrate"))
{
    var target = new SqlConnectionStringBuilder(connectionString);
    var database = target.InitialCatalog;
    if (string.IsNullOrWhiteSpace(database)) throw new InvalidOperationException("Specify a database.");
    target.InitialCatalog = "master";
    await using (var master = new SqlConnection(target.ConnectionString))
    {
        await master.OpenAsync();
        await using var create = new SqlCommand(
            "IF DB_ID(@name) IS NULL BEGIN DECLARE @sql nvarchar(max)=N'CREATE DATABASE '+QUOTENAME(@name); EXEC(@sql); END", master);
        create.Parameters.Add("@name", SqlDbType.NVarChar, 128).Value = database;
        await create.ExecuteNonQueryAsync();
    }
    await using var db = await Connect(default);
    var script = await File.ReadAllTextAsync("sql/schema.sql");
    foreach (var batch in script.Replace("\r\n", "\n").Split("\nGO\n"))
    {
        await using var query = new SqlCommand(batch, db);
        await query.ExecuteNonQueryAsync();
    }
    return;
}

app.UseDefaultFiles();
app.UseStaticFiles();
app.MapGet("/api/inventory", (CancellationToken ct) => Read("SELECT * FROM dbo.InventoryReport ORDER BY Sku", ct));
app.MapGet("/api/orders", (CancellationToken ct) => Read(
    "SELECT Id,Kind,Sku,Partner,Quantity,UnitPrice,State,PostedAt FROM dbo.Orders ORDER BY Id DESC", ct));
app.MapGet("/api/ledger", (CancellationToken ct) => Read(
    "SELECT OrderId,Debit,Credit,Amount FROM dbo.Journal ORDER BY Id DESC", ct));
app.MapGet("/api/trial-balance", (CancellationToken ct) => Read(
    "SELECT * FROM dbo.TrialBalance ORDER BY Account", ct));

app.MapPost("/api/orders", Create);
app.MapPost("/api/integrations/orders/xml", async (HttpRequest request, CancellationToken ct) =>
{
    if (!request.HasXmlContentType()) return Results.StatusCode(415);
    try
    {
        using var reader = XmlReader.Create(request.Body, new XmlReaderSettings
        {
            Async = true, DtdProcessing = DtdProcessing.Prohibit, MaxCharactersInDocument = 16384
        });
        var doc = await System.Xml.Linq.XDocument.LoadAsync(reader, System.Xml.Linq.LoadOptions.None, ct);
        var root = doc.Root;
        if (root?.Name != "order") return Results.BadRequest(new { error = "Expected an order element." });
        var id = Guid.TryParse((string?)root.Element("externalId"), out var parsed) ? parsed : Guid.Empty;
        return await Create(new(id, (string?)root.Element("kind"), (string?)root.Element("sku"),
            (string?)root.Element("partner"), (int?)root.Element("quantity") ?? 0,
            (decimal?)root.Element("unitPrice") ?? 0), ct);
    }
    catch (Exception e) when (e is XmlException or FormatException or OverflowException)
    {
        return Results.BadRequest(new { error = "Invalid XML order." });
    }
});
app.MapPost("/api/orders/{id:int}/post", async (int id, CancellationToken ct) =>
{
    try
    {
        await using var db = await Connect(ct);
        await using var cmd = new SqlCommand("dbo.PostOrder", db) { CommandType = CommandType.StoredProcedure };
        cmd.Parameters.Add("@id", SqlDbType.Int).Value = id;
        await cmd.ExecuteNonQueryAsync(ct);
        return Results.NoContent();
    }
    catch (SqlException e) when (e.Number is 50003 or 50004)
    {
        return e.Number == 50003 ? Results.NotFound(new { error = e.Message }) : Results.Conflict(new { error = e.Message });
    }
});

await app.RunAsync();

async Task<IResult> Create(Order order, CancellationToken ct)
{
    if (order.ExternalId == Guid.Empty || order.Kind is not ("purchase" or "sale")
        || string.IsNullOrWhiteSpace(order.Sku) || order.Sku.Length > 32
        || string.IsNullOrWhiteSpace(order.Partner) || order.Partner.Length > 100
        || order.Quantity is < 1 or > 1000000 || order.UnitPrice is <= 0 or > 10000000
        || decimal.Round(order.UnitPrice, 2) != order.UnitPrice)
        return Results.BadRequest(new { error = "Provide a request ID, purchase or sale, SKU, partner, positive quantity and unit price with up to two decimal places." });
    try
    {
        await using var db = await Connect(ct);
        await using var cmd = new SqlCommand("dbo.CreateOrder", db) { CommandType = CommandType.StoredProcedure };
        cmd.Parameters.Add("@externalId", SqlDbType.UniqueIdentifier).Value = order.ExternalId;
        cmd.Parameters.Add("@kind", SqlDbType.VarChar, 8).Value = order.Kind;
        cmd.Parameters.Add("@sku", SqlDbType.NVarChar, 32).Value = order.Sku.Trim();
        cmd.Parameters.Add("@partner", SqlDbType.NVarChar, 100).Value = order.Partner.Trim();
        cmd.Parameters.Add("@quantity", SqlDbType.Int).Value = order.Quantity;
        cmd.Parameters.Add(new SqlParameter("@unitPrice", SqlDbType.Decimal) { Precision = 12, Scale = 2, Value = order.UnitPrice });
        return Results.Ok(new { id = await cmd.ExecuteScalarAsync(ct) });
    }
    catch (SqlException e) when (e.Number is 50001 or 50002)
    {
        return e.Number == 50001 ? Results.BadRequest(new { error = e.Message }) : Results.Conflict(new { error = e.Message });
    }
}

async Task<SqlConnection> Connect(CancellationToken ct)
{
    var db = new SqlConnection(connectionString);
    try { await db.OpenAsync(ct); return db; }
    catch { await db.DisposeAsync(); throw; }
}

async Task<List<Dictionary<string, object?>>> Read(string sql, CancellationToken ct)
{
    await using var db = await Connect(ct);
    await using var cmd = new SqlCommand(sql, db);
    await using var reader = await cmd.ExecuteReaderAsync(ct);
    var rows = new List<Dictionary<string, object?>>();
    while (await reader.ReadAsync(ct))
    {
        var row = new Dictionary<string, object?>();
        for (var i = 0; i < reader.FieldCount; i++)
            row[reader.GetName(i)] = reader.IsDBNull(i) ? null : reader.GetValue(i);
        rows.Add(row);
    }
    return rows;
}

record Order(Guid ExternalId, string? Kind, string? Sku, string? Partner, int Quantity, decimal UnitPrice);

static class RequestExtensions
{
    public static bool HasXmlContentType(this HttpRequest request) =>
        request.ContentType?.Split(';')[0].Trim().ToLowerInvariant() is "application/xml" or "text/xml";
}
