using Microsoft.EntityFrameworkCore;
using VanBan.Entities;

namespace VanBan.Repositories;

/// <summary>EF Core ánh xạ hai bảng hiện hữu mà backend Node và .NET cùng đọc.</summary>
public sealed class VanBanDbContext(DbContextOptions<VanBanDbContext> options) : DbContext(options)
{
    public DbSet<ApplicationStateEntity> ApplicationStates => Set<ApplicationStateEntity>();
    public DbSet<SessionEntity> Sessions => Set<SessionEntity>();

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        modelBuilder.Entity<ApplicationStateEntity>(entity =>
        {
            entity.ToTable("state");
            entity.HasKey(row => row.Id);
            // Node và .NET cùng dùng hàng cố định id = 1.
            entity.Property(row => row.Id).HasColumnName("id").ValueGeneratedNever();
            entity.Property(row => row.Json).HasColumnName("json").HasColumnType("jsonb").IsRequired();
        });

        modelBuilder.Entity<SessionEntity>(entity =>
        {
            entity.ToTable("sessions");
            entity.HasKey(row => row.TokenHash);
            entity.Property(row => row.TokenHash).HasColumnName("token_hash");
            entity.Property(row => row.UserId).HasColumnName("user_id").IsRequired();
            entity.Property(row => row.Expires).HasColumnName("expires");
            entity.HasIndex(row => row.UserId).HasDatabaseName("sessions_user_id_idx");
            entity.HasIndex(row => row.Expires).HasDatabaseName("sessions_expires_idx");
        });
    }
}
