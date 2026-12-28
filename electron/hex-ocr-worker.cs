using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Imaging;
using System.Drawing.Text;
using System.IO;
using System.Globalization;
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
    private const int MaxBitmapBytes = 16 * 1024 * 1024;
    private const int MaxBase64LineChars = 22 * 1024 * 1024;
    private const long MaxImagePixels = 16L * 1024L * 1024L;
    private const int StdinBufferSize = 65536;
    private const int TrimBuilderCapacityThreshold = 2 * 1024 * 1024;

    private static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = 8 * 1024 * 1024 };
    private static readonly ManualResetEventSlim WaitGate = new ManualResetEventSlim(false);
    private static volatile int TitleRendererState; // 0 preparing, 1 available, -1 unavailable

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

    // Commands are ASCII. A BGRA header can share a pipe read with any number
    // of binary pixels, including CR/LF. Never decode bytes past the header.
    private sealed class FrameReader
    {
        private readonly Stream _stream;
        private readonly byte[] _buf = new byte[StdinBufferSize];
        private StringBuilder _sb = new StringBuilder(128);
        private int _pos;
        private int _len;

        public FrameReader(Stream stream) { _stream = stream; }

        public string ReadLine(int maxChars, out bool overflow)
        {
            overflow = false;
            if (_sb.Capacity > TrimBuilderCapacityThreshold) _sb = new StringBuilder(128);
            else _sb.Length = 0;
            while (true)
            {
                if (_pos == _len)
                {
                    _pos = 0;
                    _len = _stream.Read(_buf, 0, _buf.Length);
                    if (_len == 0) return overflow ? string.Empty : (_sb.Length == 0 ? null : _sb.ToString());
                }
                int nl = Array.IndexOf(_buf, (byte)'\n', _pos, _len - _pos);
                int end = nl < 0 ? _len : nl;
                if (!overflow)
                {
                    if (_sb.Length + end - _pos > maxChars) overflow = true;
                    else _sb.Append(Encoding.ASCII.GetString(_buf, _pos, end - _pos));
                }
                _pos = end;
                if (nl < 0) continue;
                _pos++;
                return overflow ? string.Empty : _sb.ToString();
            }
        }

        public bool ReadFrame(byte[] frame)
        {
            int offset = Math.Min(frame.Length, _len - _pos);
            if (offset != 0) System.Buffer.BlockCopy(_buf, _pos, frame, 0, offset);
            _pos += offset;
            while (offset < frame.Length)
            {
                int n = _stream.Read(frame, offset, Math.Min(StdinBufferSize, frame.Length - offset));
                if (n == 0) return false;
                offset += n;
            }
            return true;
        }
    }

    private static bool ParseBgra(string line, out int width, out int height)
    {
        width = height = 0;
        if (line.Length > 32) return false;
        string[] parts = line.Split(':');
        return parts.Length == 3
            && int.TryParse(parts[1], NumberStyles.None, CultureInfo.InvariantCulture, out width)
            && int.TryParse(parts[2], NumberStyles.None, CultureInfo.InvariantCulture, out height)
            && width > 0 && height > 0 && (long)width * height <= MaxBitmapBytes / 4;
    }

    // The preparation thread only writes before publishing TitleRendererState.
    // Afterwards the single stdin reader owns these fixed font/size pairs.
    private static readonly ManualResetEventSlim TitlesReady = new ManualResetEventSlim(false);
    private static readonly Dictionary<string, Font> TitleFonts = new Dictionary<string, Font>();

    // Looking up a family by name can enumerate every installed font, delaying
    // the first short title. Use fixed system files when present. Separate
    // collections matter for TTCs: GDI+ otherwise synthesizes another weight.
    private static readonly Dictionary<string, PrivateFontCollection> TitleCollections = new Dictionary<string, PrivateFontCollection>();

    private static FontFamily TitleFamily(string family, FontStyle style)
    {
        string file;
        switch (family)
        {
            case "Microsoft YaHei UI": file = style == FontStyle.Bold ? "msyhbd.ttc" : "msyh.ttc"; break;
            case "KaiTi": file = "simkai.ttf"; break;
            case "FangSong": file = "simfang.ttf"; break;
            case "DengXian": file = "Deng.ttf"; break;
            case "Microsoft JhengHei UI": file = "msjhbd.ttc"; break;
            case "SimSun": file = "simsun.ttc"; break;
            case "SimHei": file = "simhei.ttf"; break;
            case "Noto Sans SC Medium": file = "NotoSansSC-VF.ttf"; break;
            default: return new FontFamily(family);
        }
        PrivateFontCollection faces;
        if (!TitleCollections.TryGetValue(file, out faces))
        {
            try
            {
                string folder = Environment.GetFolderPath(Environment.SpecialFolder.Fonts);
                if (Path.IsPathRooted(folder) && File.Exists(Path.Combine(folder, file)))
                {
                    faces = new PrivateFontCollection();
                    faces.AddFontFile(Path.Combine(folder, file));
                }
            }
            catch
            {
                if (faces != null) faces.Dispose();
                faces = null;
            }
            TitleCollections[file] = faces;
        }
        if (faces != null)
        {
            try { return new FontFamily(family, faces); }
            catch (ArgumentException) { }
        }
        // A different OS version or optional language pack can use other files.
        return new FontFamily(family);
    }

    private static Font GetTitleFont(string family, int size, FontStyle style)
    {
        string key = family + "/" + size + "/" + style;
        Font font;
        if (TitleFonts.TryGetValue(key, out font)) return font;
        font = null;
        try
        {
            using (var face = TitleFamily(family, style))
                font = new Font(face, size, style, GraphicsUnit.Pixel);
        }
        catch (ArgumentException) { } // Optional family or weight is absent.
        TitleFonts[key] = font;
        return font;
    }

    private static void PrepareTitleRenderer(object state)
    {
        try
        {
            var regular = GetTitleFont("Microsoft YaHei UI", 32, FontStyle.Regular);
            if (regular != null) GetTitleFont("Microsoft YaHei UI", 32, FontStyle.Bold);
            TitleRendererState = regular == null ? -1 : 1;
        }
        catch { TitleRendererState = -1; }
        finally { TitlesReady.Set(); }
    }

    private static void DrawTitleRow(Graphics g, string[] names, string family, int size, FontStyle style, int stride, int offset)
    {
        var font = GetTitleFont(family, size, style);
        if (font == null) return;
        for (int i = 0; i < names.Length; i++)
            g.DrawString(names[i], font, Brushes.White, 2, i * stride + offset + 2);
    }

    // Rasterize only bounded local dictionary names. No screen pixels,
    // paths, font names or arbitrary sizes come from the command.
    private static Dictionary<string, object> RenderTitles(string encoded, bool compact, bool fine)
    {
        if (encoded.Length > 4096) return null;
        var names = Json.Deserialize<string[]>(Encoding.UTF8.GetString(Convert.FromBase64String(encoded)));
        if (names == null || names.Length < 1 || names.Length > 8) return null;
        int width = 128;
        foreach (var name in names)
        {
            if (String.IsNullOrWhiteSpace(name) || name.Length > 16) return null;
            foreach (char ch in name) if (Char.IsControl(ch)) return null;
            width = Math.Max(width, name.Length * (fine ? 16 : compact ? 22 : 32) + 48);
        }
        int stride = fine ? 192 : compact ? 252 : 128;
        using (var image = new Bitmap(width, names.Length * stride, PixelFormat.Format32bppArgb))
        using (var stream = new MemoryStream())
        {
            using (var g = Graphics.FromImage(image))
            {
                g.Clear(Color.Black);
                g.TextRenderingHint = TextRenderingHint.AntiAliasGridFit;
                if (fine)
                {
                    // Optional third pass for tiny strokes and serif glyphs.
                    DrawTitleRow(g, names, "KaiTi", 16, FontStyle.Bold, stride, 0);
                    DrawTitleRow(g, names, "KaiTi", 13, FontStyle.Bold, stride, 24);
                    DrawTitleRow(g, names, "FangSong", 12, FontStyle.Regular, stride, 48);
                    DrawTitleRow(g, names, "FangSong", 14, FontStyle.Regular, stride, 72);
                    DrawTitleRow(g, names, "DengXian", 13, FontStyle.Regular, stride, 96);
                    DrawTitleRow(g, names, "Microsoft JhengHei UI", 12, FontStyle.Bold, stride, 120);
                    DrawTitleRow(g, names, "SimSun", 12, FontStyle.Bold, stride, 144);
                    DrawTitleRow(g, names, "SimHei", 14, FontStyle.Bold, stride, 168);
                }
                else if (compact)
                {
                    DrawTitleRow(g, names, "Microsoft YaHei UI", 22, FontStyle.Bold, stride, 0);
                    DrawTitleRow(g, names, "Noto Sans SC Medium", 22, FontStyle.Bold, stride, 40);
                    DrawTitleRow(g, names, "SimHei", 13, FontStyle.Regular, stride, 80);
                    DrawTitleRow(g, names, "Microsoft YaHei UI", 13, FontStyle.Regular, stride, 104);
                    DrawTitleRow(g, names, "Noto Sans SC Medium", 13, FontStyle.Bold, stride, 128);
                    DrawTitleRow(g, names, "Microsoft YaHei UI", 12, FontStyle.Bold, stride, 152);
                    DrawTitleRow(g, names, "SimSun", 12, FontStyle.Regular, stride, 176);
                    DrawTitleRow(g, names, "SimSun", 14, FontStyle.Bold, stride, 200);
                    DrawTitleRow(g, names, "SimSun", 16, FontStyle.Bold, stride, 224);
                }
                else
                {
                    DrawTitleRow(g, names, "Microsoft YaHei UI", 32, FontStyle.Bold, stride, 0);
                    DrawTitleRow(g, names, "Microsoft YaHei UI", 32, FontStyle.Regular, stride, 64);
                }
            }
            image.Save(stream, ImageFormat.Png);
            if (stream.Length > 160 * 1024) return null;
            return new Dictionary<string, object> { { "png", Convert.ToBase64String(stream.ToArray()) } };
        }
    }

    [MTAThread]
    private static int Main()
    {
        Console.OutputEncoding = new UTF8Encoding(false);
        var lineReader = new FrameReader(Console.OpenStandardInput(StdinBufferSize));
        byte[] pixels = null;

        // Discover fonts in parallel with WinRT, including on the first request.
        ThreadPool.QueueUserWorkItem(PrepareTitleRenderer);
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
            { "language", languageTag },
            { "bgra", true },
            { "titleAtlas", true },
            { "compactAtlas", true },
            { "fineAtlas", true },
            { "waitForAtlas", true }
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

            bool framingError = false;
            bool fine = trimmed.StartsWith("FINE:", StringComparison.Ordinal);
            bool compact = trimmed.StartsWith("SMALL:", StringComparison.Ordinal);
            bool wait = trimmed.StartsWith("STATIC:", StringComparison.Ordinal);
            if (!overflow && (wait || compact || fine || trimmed.StartsWith("TITLES:", StringComparison.Ordinal)))
            {
                try
                {
                    // An imported screenshot has no next live frame. Only that
                    // request may wait briefly for optional font discovery.
                    if (wait && TitleRendererState == 0) TitlesReady.Wait(650);
                    int state = TitleRendererState;
                    if (state == 0) status = "preparing_titles";
                    else if (state < 0) status = "font_unavailable";
                    else
                    {
                        var atlas = RenderTitles(trimmed.Substring(fine ? 5 : compact ? 6 : 7), compact, fine);
                        if (atlas != null) { rows.Add(atlas); status = "ok"; }
                    }
                }
                catch { status = "decode_error"; }
            }
            else if (!overflow && trimmed.StartsWith("BGRA:", StringComparison.Ordinal))
            {
                int width, height;
                if (!ParseBgra(trimmed, out width, out height))
                {
                    status = "decode_error";
                    framingError = true;
                }
                else
                {
                    int n = width * height * 4;
                    if (pixels == null || pixels.Length != n) pixels = new byte[n];
                    if (!lineReader.ReadFrame(pixels))
                    {
                        status = "decode_error";
                        framingError = true;
                    }
                    else if (engine == null) status = "no_language_pack";
                    else
                    {
                        try
                        {
                            if (width > OcrEngine.MaxImageDimension || height > OcrEngine.MaxImageDimension)
                                throw new InvalidOperationException("Image dimensions exceed OCR limits");
                            using (var writer = new DataWriter())
                            {
                                writer.WriteBytes(pixels);
                                using (var bmp = SoftwareBitmap.CreateCopyFromBuffer(writer.DetachBuffer(),
                                    BitmapPixelFormat.Bgra8, width, height, BitmapAlphaMode.Premultiplied))
                                {
                                    rows = RecognizeBitmap(engine, bmp);
                                }
                            }
                            status = rows.Count > 0 ? "ok" : "empty";
                        }
                        catch { status = "decode_error"; }
                    }
                }
            }
            else if (engine == null)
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
            // An invalid length cannot be resynchronized by scanning for a
            // newline in opaque pixels. Require a fresh worker in that case.
            if (framingError) break;
        }
        if (TitleRendererState != 0)
        {
            foreach (var font in TitleFonts.Values) if (font != null) font.Dispose();
            foreach (var collection in TitleCollections.Values) if (collection != null) collection.Dispose();
        }
        return 0;
    }

    private static List<Dictionary<string, object>> RecognizeBytes(OcrEngine engine, byte[] bytes)
    {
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
                return RecognizeBitmap(engine, bmp);
            }
        }
    }

    private static List<Dictionary<string, object>> RecognizeBitmap(OcrEngine engine, SoftwareBitmap bmp)
    {
        var rows = new List<Dictionary<string, object>>();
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
