namespace VanBan.Entities;

public sealed record PasswordCredential(string Salt, string Hash);
