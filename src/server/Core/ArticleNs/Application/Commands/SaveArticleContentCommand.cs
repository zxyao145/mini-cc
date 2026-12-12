using MediatR;
using MiniCc.Api.Core.ArticleNs.Application.DTOs;
using MiniCc.Api.Shared;
using System.ComponentModel.DataAnnotations;
using System.Text.RegularExpressions;

namespace MiniCc.Api.Core.ArticleNs.Application.Commands;

public record SaveArticleContentCommand(
    [Required, StringLength(2000)] string Url,
    [Required] string OriginalContent,
    [Required] string ReadableContent,
    [Required, StringLength(500)] string? Title,
    [StringLength(200)] string? Author,
    [StringLength(1000)] string? Summary,
    [StringLength(2000)] string? ImageUrl
) : IRequest<Result<ArticleDto>>, IValidatableObject
{
    private static readonly Regex LocalSource = new(
        @"\Aminicc-local:[0-9a-f]{64}/(?:[A-Za-z0-9_.!~*'()-]|%[0-9A-F]{2})*\.(?i:html?|md|markdown)\z",
        RegexOptions.NonBacktracking);

    internal bool IsLocalDocument() => LocalSource.IsMatch(Url);

    public IEnumerable<ValidationResult> Validate(ValidationContext validationContext)
    {
        if (!new UrlAttribute().IsValid(Url) && !IsLocalDocument())
            yield return new ValidationResult("The Url field must be a valid URL or local document identifier.", [nameof(Url)]);
    }
}
