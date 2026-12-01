using System.Text;
using MailKit.Net.Smtp;
using MailKit.Security;
using MimeKit;
using VanBan.Repositories;

namespace VanBan.Services;

public sealed class TaskEmailWorker(
    IServiceScopeFactory scopes,
    IConfiguration configuration,
    ILogger<TaskEmailWorker> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        if (!configuration.GetValue<bool>("SMTP_ENABLED")) return;
        var settings = ReadSettings(configuration);
        using var timer = new PeriodicTimer(TimeSpan.FromSeconds(15));
        do
        {
            try
            {
                await FlushAsync(settings, stoppingToken);
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                return;
            }
            catch (Exception)
            {
                // Lỗi SMTP hoặc chuỗi kết nối có thể chứa thông tin cấu hình riêng.
                logger.LogError("Không xử lý được hàng đợi email giao nhiệm vụ.");
            }
        }
        while (await timer.WaitForNextTickAsync(stoppingToken));
    }

    private async Task FlushAsync(SmtpSettings settings, CancellationToken stoppingToken)
    {
        await using var scope = scopes.CreateAsyncScope();
        var repository = scope.ServiceProvider.GetRequiredService<BusinessRepository>();
        for (var index = 0; index < 10 && !stoppingToken.IsCancellationRequested; index++)
        {
            var job = await repository.ClaimMailAsync(stoppingToken);
            if (job is null) return;
            var delivered = false;
            try
            {
                using var timeout = CancellationTokenSource.CreateLinkedTokenSource(stoppingToken);
                timeout.CancelAfter(TimeSpan.FromSeconds(30));
                await SendAsync(settings, job, timeout.Token);
                delivered = true;
            }
            catch (Exception) when (!stoppingToken.IsCancellationRequested)
            {
                logger.LogWarning("Không gửi được email giao nhiệm vụ.");
            }
            await repository.CompleteMailAsync(job, delivered, stoppingToken);
        }
    }

    private static async Task SendAsync(SmtpSettings settings, TaskMailJob job, CancellationToken cancellationToken)
    {
        using var client = new SmtpClient();
        await client.ConnectAsync(settings.Host, settings.Port, settings.Security, cancellationToken);
        if (settings.User is not null && settings.Password is not null)
            await client.AuthenticateAsync(settings.User, settings.Password, cancellationToken);

        using var message = new MimeMessage();
        message.From.Add(settings.From);
        message.To.Add(MailboxAddress.Parse(job.Recipient));
        message.Subject = job.Subject;
        message.MessageId = $"task-{Convert.ToHexStringLower(Encoding.UTF8.GetBytes(job.Key))}@{settings.PublicUrl.Host}";
        message.Body = new TextPart("plain") { Text = job.Body };
        await client.SendAsync(new SmtpSendRequest(message), cancellationToken);
        // Sau khi máy chủ xác nhận đã nhận message, lỗi đóng phiên không khiến job bị gửi lại.
    }

    internal static Uri ApplicationUrl(IConfiguration config)
    {
        var configuredUrl = config["APP_PUBLIC_URL"];
        if (string.IsNullOrWhiteSpace(configuredUrl)) configuredUrl = "https://quantrikpi-frontend.vercel.app";
        if (!Uri.TryCreate(configuredUrl, UriKind.Absolute, out var uri) || uri.Scheme is not ("http" or "https"))
            throw new InvalidOperationException("APP_PUBLIC_URL phải là địa chỉ HTTP/HTTPS.");
        return uri;
    }

    private static SmtpSettings ReadSettings(IConfiguration config)
    {
        var host = config["SMTP_HOST"];
        var sender = config["SMTP_FROM"];
        var user = config["SMTP_USER"];
        var password = config["SMTP_PASS"];
        var port = config.GetValue<int?>("SMTP_PORT") ?? 587;
        if (string.IsNullOrWhiteSpace(host) || string.IsNullOrWhiteSpace(sender) || port is < 1 or > 65535)
            throw new InvalidOperationException("Thiếu hoặc sai SMTP_HOST, SMTP_PORT, SMTP_FROM.");
        if (string.IsNullOrEmpty(user) != string.IsNullOrEmpty(password))
            throw new InvalidOperationException("Cần cấu hình đồng thời SMTP_USER và SMTP_PASS.");
        var implicitTls = config.GetValue<bool?>("SMTP_SECURE") ?? port == 465;
        var mode = implicitTls ? SecureSocketOptions.SslOnConnect : SecureSocketOptions.StartTls;
        return new(host, port, MailboxAddress.Parse(sender), string.IsNullOrEmpty(user) ? null : user,
            string.IsNullOrEmpty(password) ? null : password, mode, ApplicationUrl(config));
    }

    private sealed record SmtpSettings(string Host, int Port, MailboxAddress From, string? User,
        string? Password, SecureSocketOptions Security, Uri PublicUrl);
}
