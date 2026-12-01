using Microsoft.EntityFrameworkCore;
using Npgsql;
using VanBan.Repositories;
using VanBan.Services;

var builder = WebApplication.CreateBuilder(args);

var configuredConnection = builder.Configuration.GetConnectionString("DefaultConnection");
if (string.IsNullOrWhiteSpace(configuredConnection))
{
    throw new InvalidOperationException(
        "Thiếu ConnectionStrings:DefaultConnection. Cấu hình bằng User Secrets hoặc biến môi trường ConnectionStrings__DefaultConnection.");
}

var databaseSchema = Environment.GetEnvironmentVariable("DATABASE_SCHEMA") ?? "public";
if (!System.Text.RegularExpressions.Regex.IsMatch(databaseSchema, "^[a-z][a-z0-9_]{0,62}$"))
{
    throw new InvalidOperationException("DATABASE_SCHEMA chỉ được chứa chữ thường, số và dấu gạch dưới.");
}

// Search Path giúp EF Core đọc đúng các bảng state/sessions trong schema Neon
// mà backend Node hiện tại đang dùng. Mặc định là public.
var connectionBuilder = new NpgsqlConnectionStringBuilder(configuredConnection)
{
    SearchPath = databaseSchema,
};

builder.Services.AddDbContext<VanBanDbContext>(options =>
    options.UseNpgsql(
        connectionBuilder.ConnectionString,
        postgres => postgres.MigrationsHistoryTable("__EFMigrationsHistory", databaseSchema)));

builder.Services.AddHttpContextAccessor();
builder.Services.AddScoped<IRepository, Repository>();
builder.Services.AddScoped<BusinessRepository>();
builder.Services.AddScoped<IAuthRepository, AuthRepository>();
builder.Services.AddScoped<IAuthService, AuthService>();
builder.Services.AddScoped<IEvidenceRepository, EvidenceRepository>();
builder.Services.AddScoped<IEvidenceService, EvidenceService>();
builder.Services.AddScoped<IBusinessCommandService, BusinessCommandService>();
builder.Services.AddHostedService<TaskEmailWorker>();
builder.Services.AddScoped<ICurrentUserService, CurrentUserService>();
builder.Services.AddScoped<IWorkspaceService, WorkspaceService>();
builder.Services.AddScoped<IStateCommandService, StateCommandService>();
builder.Services.AddControllers();
builder.Services.AddProblemDetails();

var app = builder.Build();
app.UseExceptionHandler();
app.Use(async (context, next) =>
{
    var request = context.Request;
    if (request.Path.StartsWithSegments("/api") && !HttpMethods.IsGet(request.Method) && !HttpMethods.IsHead(request.Method))
    {
        var origin = request.Headers.Origin.ToString();
        var fromAnotherSite = request.Headers["Sec-Fetch-Site"].ToString() == "cross-site";
        var wrongOrigin = origin.Length != 0
            && !string.Equals(origin, $"http://{request.Host}", StringComparison.OrdinalIgnoreCase)
            && !string.Equals(origin, $"https://{request.Host}", StringComparison.OrdinalIgnoreCase);
        if (fromAnotherSite || wrongOrigin)
        {
            context.Response.StatusCode = StatusCodes.Status403Forbidden;
            await context.Response.WriteAsJsonAsync(new { code = "HTTP_403", message = "Nguồn yêu cầu không hợp lệ." });
            return;
        }
    }
    await next();
});
app.MapControllers();
app.Run();

public partial class Program { }
