namespace VanBan.Entities;

/// <summary>Phiên đăng nhập legacy; DB chỉ lưu SHA-256 của token cookie.</summary>
public sealed class SessionEntity
{
    public required string TokenHash { get; set; }
    public required string UserId { get; set; }
    public long Expires { get; set; }
}
