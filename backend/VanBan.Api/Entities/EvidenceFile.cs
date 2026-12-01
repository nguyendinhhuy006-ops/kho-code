namespace VanBan.Entities;

public sealed record EvidenceFile(string Id, string Name, string MimeType, int Size, string UploadedAt, string UploadedBy);
public sealed record EvidenceDownload(string Name, string MimeType, string ItemId, byte[] Content);
public sealed record EvidenceUpload(string Name, string MimeType, byte[] Content);
