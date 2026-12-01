using System.Text.Json.Serialization;

namespace VanBan.Entities;

/// <summary>Thông tin người dùng được đọc từ mảng users trong state JSONB.</summary>
public sealed class UserEntity
{
    [JsonPropertyName("id")] public required string Id { get; init; }
    [JsonPropertyName("name")] public required string Name { get; init; }
    [JsonPropertyName("email")] public required string Email { get; init; }
    [JsonPropertyName("role")] public required string Role { get; init; }
    [JsonPropertyName("unitId")] public required string UnitId { get; init; }
    [JsonPropertyName("active")] public bool Active { get; init; }
}
