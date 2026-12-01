using System.Security.Cryptography;
using System.Text;
using Org.BouncyCastle.Crypto.Generators;
using VanBan.Entities;

namespace VanBan.Services;

public static class PasswordHasher
{
    private static readonly string DummySalt = Convert.ToHexStringLower(RandomNumberGenerator.GetBytes(24));
    private static readonly byte[] DummyHash = RandomNumberGenerator.GetBytes(64);

    public static PasswordCredential Create(string password)
    {
        if (password.Length is < 12 or > 128)
            throw new ApiFault(400, "HTTP_400", "Mật khẩu cần có từ 12 đến 128 ký tự.");

        var salt = Convert.ToHexStringLower(RandomNumberGenerator.GetBytes(24));
        return new PasswordCredential(salt, Convert.ToHexStringLower(Derive(password, salt)));
    }

    public static bool Verify(string password, PasswordCredential? credential)
    {
        var actual = Derive(password, credential?.Salt ?? DummySalt);
        var expected = DummyHash;
        if (credential is not null)
        {
            try { expected = Convert.FromHexString(credential.Hash); }
            catch (FormatException) { return false; }
        }

        return CryptographicOperations.FixedTimeEquals(actual, expected) && credential is not null;
    }

    // Dữ liệu hiện có sử dụng mặc định Node scrypt, với salt là chuỗi hex UTF-8.
    private static byte[] Derive(string password, string salt) =>
        SCrypt.Generate(Encoding.UTF8.GetBytes(password), Encoding.UTF8.GetBytes(salt), 16384, 8, 1, 64);
}
