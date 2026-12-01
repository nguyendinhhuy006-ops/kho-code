using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using VanBan.Repositories;

namespace VanBan.Api.Migrations;

[DbContext(typeof(VanBanDbContext))]
public sealed class VanBanDbContextModelSnapshot : ModelSnapshot
{
    protected override void BuildModel(ModelBuilder modelBuilder)
    {
        modelBuilder
            .HasAnnotation("ProductVersion", "10.0.13")
            .HasAnnotation("Relational:MaxIdentifierLength", 63);

        modelBuilder.UseIdentityByDefaultColumns();

        modelBuilder.Entity("VanBan.Entities.ApplicationStateEntity", entity =>
        {
            entity.Property<int>("Id")
                .HasColumnType("integer")
                .HasColumnName("id")
                .ValueGeneratedNever();

            entity.Property<string>("Json")
                .IsRequired()
                .HasColumnType("jsonb")
                .HasColumnName("json");

            entity.HasKey("Id");
            entity.ToTable("state");
        });

        modelBuilder.Entity("VanBan.Entities.SessionEntity", entity =>
        {
            entity.Property<string>("TokenHash")
                .HasColumnType("text")
                .HasColumnName("token_hash");

            entity.Property<string>("UserId")
                .IsRequired()
                .HasColumnType("text")
                .HasColumnName("user_id");

            entity.Property<long>("Expires")
                .HasColumnType("bigint")
                .HasColumnName("expires");

            entity.HasKey("TokenHash");
            entity.HasIndex("UserId").HasDatabaseName("sessions_user_id_idx");
            entity.HasIndex("Expires").HasDatabaseName("sessions_expires_idx");
            entity.ToTable("sessions");
        });
    }
}
