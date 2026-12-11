using System;
using System.Collections.Generic;
using System.IO;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using Windows.Foundation;
using Windows.Globalization;
using Windows.Graphics.Imaging;
using Windows.Media.Ocr;
using Windows.Storage.Streams;

internal static class Program
{
    private const int MaxPngBytes = 16 * 1024 * 1024;
    private const int MaxBase64LineChars = 22 * 1024 * 1024;
    private const long MaxImagePixels = 16L * 1024L * 1024L;
    private const int StdinBufferSize = 65536;
    private const int TrimBuilderCapacityThreshold = 2 * 1024 * 1024;

    private static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = 8 * 1024 * 1024 };
    private static readonly ManualResetEventSlim WaitGate = new ManualResetEventSlim(false);

    private static T AwaitOp<T>(IAsyncOperation<T> op)
    {
        try
        {
            WaitGate.Reset();
            op.Completed = delegate { WaitGate.Set(); };
            WaitGate.Wait();
            if (op.Status == AsyncStatus.Error) throw op.ErrorCode ?? new Exception("WinRT async error");
            if (op.Status == AsyncStatus.Canceled) throw new OperationCanceledException();
            return op.GetResults();
        }
        finally
        {
            try { op.Close(); } catch { }
        }
    }

    private sealed class BoundedLineReader
    {
        private readonly Stream _stream;
        private readonly Decoder _decoder;
        private readonly byte[] _byteBuf;
        private readonly char[] _buf;
        private StringBuilder _sb;
        private int _pos;
        private int _len;

        public BoundedLineReader(Stream stream, int bufferBytes)
        {
            _stream = stream;
            _decoder = new UTF8Encoding(false).GetDecoder();
            _byteBuf = new byte[bufferBytes];
            _buf = new char[Encoding.UTF8.GetMaxCharCount(bufferBytes)];
            _sb = new StringBuilder(65536);
        }

        public string ReadLine(int maxChars, out bool overflow)
        {
            overflow = false;
            if (_sb.Capacity > TrimBuilderCapacityThreshold)
            {
                _sb = new StringBuilder(65536);
            }
            else
            {
                _sb.Length = 0;
            }
            bool sawAny = false;
            while (true)
            {
                while (_pos >= _len)
                {
                    _pos = 0;
                    int bytesRead = _stream.Read(_byteBuf, 0, _byteBuf.Length);
                    if (bytesRead <= 0)
                    {
                        return sawAny ? (overflow ? string.Empty : _sb.ToString()) : null;
                    }
                    _len = _decoder.GetChars(_byteBuf, 0, bytesRead, _buf, 0, false);
                }
                sawAny = true;
                int start = _pos;
                int nl = -1;
                for (int i = start; i < _len; i++)
                {
                    if (_buf[i] == '\n')
                    {
                        nl = i;
                        break;
                    }
                }
                int end = nl >= 0 ? nl : _len;
                _pos = nl >= 0 ? nl + 1 : _len;

                if (!overflow && end > start)
                {
                    int segStart = start;
                    for (int i = start; i < end; i++)
                    {
                        if (_buf[i] == '\r')
                        {
                            if (i > segStart && !AppendChecked(_buf, segStart, i - segStart, maxChars))
                            {
                                overflow = true;
                                break;
                            }
                            segStart = i + 1;
                        }
                    }
                    if (!overflow && end > segStart && !AppendChecked(_buf, segStart, end - segStart, maxChars))
                    {
                        overflow = true;
                    }
                }
                if (nl >= 0)
                {
                    return overflow ? string.Empty : _sb.ToString();
                }
            }
        }

        private bool AppendChecked(char[] buf, int index, int count, int maxChars)
        {
            if (_sb.Length + count > maxChars)
            {
                _sb.Length = 0;
                return false;
            }
            _sb.Append(buf, index, count);
            return true;
        }
    }

    [MTAThread]
    private static int Main()
    {
        Console.OutputEncoding = new UTF8Encoding(false);
        var lineReader = new BoundedLineReader(Console.OpenStandardInput(StdinBufferSize), StdinBufferSize);

        OcrEngine engine = null;
        string languageTag = "";
        try
        {
            var zh = new Language("zh-Hans-CN");
            if (OcrEngine.IsLanguageSupported(zh))
            {
                engine = OcrEngine.TryCreateFromLanguage(zh);
            }
        }
        catch { }

        if (engine == null)
        {
            try
            {
                engine = OcrEngine.TryCreateFromUserProfileLanguages();
            }
            catch { }
        }

        if (engine != null)
        {
            try { languageTag = engine.RecognizerLanguage.LanguageTag ?? ""; } catch { }
        }

        Console.Out.WriteLine("READY " + Json.Serialize(new Dictionary<string, object>
        {
            { "engine", engine != null },
            { "language", languageTag }
        }));
        Console.Out.Flush();

        string line;
        bool overflow;
        while ((line = lineReader.ReadLine(MaxBase64LineChars, out overflow)) != null)
        {
            var trimmed = line.Trim();
            if (!overflow && trimmed == "EXIT") break;

            var status = "empty";
            var rows = new List<Dictionary<string, object>>();

            if (engine == null)
            {
                status = "no_language_pack";
            }
            else if (overflow)
            {
                status = "decode_error";
            }
            else if (trimmed.Length > 0)
            {
                if (!trimmed.StartsWith("B64:", StringComparison.Ordinal))
                {
                    status = "decode_error";
                }
                else
                {
                    byte[] bytes = null;
                    try
                    {
                        bytes = Convert.FromBase64String(trimmed.Substring(4));
                        if (bytes.Length == 0 || bytes.Length > MaxPngBytes)
                        {
                            bytes = null;
                            status = "decode_error";
                        }
                    }
                    catch
                    {
                        status = "decode_error";
                    }

                    if (bytes != null)
                    {
                        try
                        {
                            rows = RecognizeBytes(engine, bytes);
                            status = rows.Count > 0 ? "ok" : "empty";
                        }
                        catch
                        {
                            status = "decode_error";
                        }
                    }
                }
            }

            Console.Out.WriteLine(Json.Serialize(new Dictionary<string, object>
            {
                { "status", status },
                { "rows", rows }
            }));
            Console.Out.Flush();
        }
        return 0;
    }

    private static List<Dictionary<string, object>> RecognizeBytes(OcrEngine engine, byte[] bytes)
    {
        var rows = new List<Dictionary<string, object>>();
        using (var stream = new InMemoryRandomAccessStream())
        {
            using (var writer = new DataWriter(stream))
            {
                writer.WriteBytes(bytes);
                AwaitOp<uint>(writer.StoreAsync());
                writer.DetachStream();
            }
            stream.Seek(0);
            var decoder = AwaitOp(BitmapDecoder.CreateAsync(stream));
            uint maxDim = OcrEngine.MaxImageDimension;
            uint wPx = decoder.PixelWidth;
            uint hPx = decoder.PixelHeight;
            if (wPx == 0 || hPx == 0 || wPx > maxDim || hPx > maxDim || ((long)wPx * (long)hPx) > MaxImagePixels)
            {
                throw new InvalidOperationException("Image dimensions exceed OCR limits");
            }
            using (var bmp = AwaitOp(decoder.GetSoftwareBitmapAsync()))
            {
                var result = AwaitOp(engine.RecognizeAsync(bmp));
                foreach (var ocrLine in result.Lines)
                {
                    var words = ocrLine.Words;
                    if (words == null || words.Count == 0) continue;

                    var segText = new StringBuilder();
                    double minX = 999999.0, minY = 999999.0, maxX = 0.0, maxY = 0.0, segH = 0.0;
                    double? prevRight = null;

                    foreach (var w in words)
                    {
                        var r = w.BoundingRect;
                        double gap = prevRight.HasValue ? r.X - prevRight.Value : 0.0;
                        double splitAt = Math.Max(segH * 2.2, 48.0);

                        if (segText.Length > 0 && gap > splitAt)
                        {
                            EmitSegment(rows, segText, minX, minY, maxX, maxY);
                            segText.Clear();
                            minX = 999999.0; minY = 999999.0; maxX = 0.0; maxY = 0.0; segH = 0.0;
                        }

                        var wordText = w.Text ?? "";
                        for (int i = 0; i < wordText.Length; i++)
                        {
                            if (!char.IsWhiteSpace(wordText[i])) segText.Append(wordText[i]);
                        }
                        if (r.X < minX) minX = r.X;
                        if (r.Y < minY) minY = r.Y;
                        if (r.X + r.Width > maxX) maxX = r.X + r.Width;
                        if (r.Y + r.Height > maxY) maxY = r.Y + r.Height;
                        if (r.Height > segH) segH = r.Height;
                        prevRight = r.X + r.Width;
                    }

                    if (segText.Length > 0)
                    {
                        EmitSegment(rows, segText, minX, minY, maxX, maxY);
                    }
                }
            }
        }
        return rows;
    }

    private static void EmitSegment(List<Dictionary<string, object>> rows, StringBuilder text, double minX, double minY, double maxX, double maxY)
    {
        if (maxX <= minX || maxY <= minY) return;
        var clean = text.ToString().Trim();
        if (clean.Length == 0) return;
        rows.Add(new Dictionary<string, object>
        {
            { "text", clean },
            { "x", Math.Round(minX, 1) },
            { "y", Math.Round(minY, 1) },
            { "width", Math.Round(maxX - minX, 1) },
            { "height", Math.Round(maxY - minY, 1) }
        });
    }
}
