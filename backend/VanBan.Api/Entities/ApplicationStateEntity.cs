namespace VanBan.Entities;

/// <summary>
/// Hàng JSONB `state` do backend hiện tại sử dụng để lưu toàn bộ dữ liệu nghiệp vụ.
/// Entity này ánh xạ bảng sẵn có, không tạo một kho dữ liệu song song.
/// </summary>
public sealed class ApplicationStateEntity
{
    public int Id { get; set; }
    public required string Json { get; set; }
}
