using System;
using System.Collections;
using System.Collections.Generic;
using System.IO;
using UnityEngine;

namespace ArMapSample
{
    /// <summary>
    /// Gets the recordings (armap-*.arfr in Application.persistentDataPath, and the GPS logs armap-*.geo.jsonl of street
    /// recordings) off the phone without a cable: copies
    /// them into the public Downloads folder (Download/ARMap, through MediaStore: no permission needed, Android 10+)
    /// and opens Android's share menu (Telegram, Google Drive, e-mail…) with them. Android's own app folder
    /// (Android/data/…) is hidden on many phones. Nothing is sent anywhere unless the user picks an app.
    /// </summary>
    public sealed class RecordingShare
    {
        public const string Folder = "ARMap";
        /// <summary>What is happening, for the status line (null: nothing).</summary>
        public string Status { get; private set; }
        public bool Busy { get; private set; }

        private readonly HashSet<string> _exported = new HashSet<string>();
        private readonly List<AndroidJavaObject> _uris = new List<AndroidJavaObject>();

        /// <summary>Recordings on the phone, newest first.</summary>
        public static List<string> Recordings()
        {
            var dir = Application.persistentDataPath;
            var files = Directory.Exists(dir) ? new List<string>(Directory.GetFiles(dir, "armap-*.arfr")) : new List<string>();
            // GPS and compass beside street recordings (DeviceGeoLog).
            if (Directory.Exists(dir)) files.AddRange(Directory.GetFiles(dir, "armap-*.geo.jsonl"));
            files.Sort((a, b) => File.GetLastWriteTimeUtc(b).CompareTo(File.GetLastWriteTimeUtc(a)));
            return files;
        }

        /// <summary>Copies the recordings not copied yet to Download/ARMap, then opens the share menu with all of them.</summary>
        public IEnumerator ExportAndShare()
        {
            if (Busy) yield break;
            Busy = true;
            try
            {
                var files = Recordings();
                if (files.Count == 0) { Status = "Записей нет"; yield break; }
#if UNITY_ANDROID && !UNITY_EDITOR
                using var sdk = new AndroidJavaClass("android.os.Build$VERSION");
                if (sdk.GetStatic<int>("SDK_INT") < 29) { Status = "Нужен Android 10 или новее"; yield break; }
                using var player = new AndroidJavaClass("com.unity3d.player.UnityPlayer");
                using var activity = player.GetStatic<AndroidJavaObject>("currentActivity");
                using var resolver = activity.Call<AndroidJavaObject>("getContentResolver");
                for (int i = 0; i < files.Count; i++)
                {
                    var f = files[i];
                    if (_exported.Contains(f)) continue;
                    AndroidJavaObject uri = null;
                    string error = null;
                    var copy = Copy(resolver, f, (done, total) => Status = $"Копирую в Загрузки/{Folder}: {Path.GetFileName(f)}, {100.0 * done / Math.Max(1, total):F0} %",
                        u => uri = u, e => error = e);
                    while (copy.MoveNext()) yield return copy.Current;
                    if (error != null) { Status = "Не удалось скопировать: " + error; yield break; }
                    _exported.Add(f);
                    _uris.Add(uri);
                }
                Share(activity, _uris);
                Status = $"Записи в Загрузки/{Folder}. Выберите, куда отправить.";
#else
                Status = "Поделиться можно только на Android";
#endif
            }
            finally { Busy = false; }
        }

#if UNITY_ANDROID && !UNITY_EDITOR
        private static IEnumerator Copy(AndroidJavaObject resolver, string path, Action<long, long> progress, Action<AndroidJavaObject> done, Action<string> fail)
        {
            AndroidJavaObject uri, stream;
            try
            {
                using var values = new AndroidJavaObject("android.content.ContentValues");
                values.Call("put", "_display_name", Path.GetFileName(path));
                values.Call("put", "mime_type", "application/octet-stream");
                values.Call("put", "relative_path", "Download/" + Folder);
                using var downloads = new AndroidJavaClass("android.provider.MediaStore$Downloads");
                using var collection = downloads.GetStatic<AndroidJavaObject>("EXTERNAL_CONTENT_URI");
                uri = resolver.Call<AndroidJavaObject>("insert", collection, values);
                if (uri == null) { fail("MediaStore отказал"); yield break; }
                stream = resolver.Call<AndroidJavaObject>("openOutputStream", uri);
            }
            catch (Exception e) { fail(e.Message); yield break; }
            using (stream)
            using (var input = File.OpenRead(path))
            {
                var buf = new byte[1 << 20];
                long total = input.Length, sent = 0;
                var frame = System.Diagnostics.Stopwatch.StartNew();
                while (true)
                {
                    int n;
                    try
                    {
                        n = input.Read(buf, 0, buf.Length);
                        if (n <= 0) break;
                        // AndroidJavaObject marshals sbyte[] as Java byte[].
                        var chunk = new sbyte[n];
                        Buffer.BlockCopy(buf, 0, chunk, 0, n);
                        stream.Call("write", chunk, 0, n);
                        sent += n;
                    }
                    catch (Exception e) { fail(e.Message); yield break; }
                    progress(sent, total);
                    if (frame.ElapsedMilliseconds > 30) { frame.Restart(); yield return null; }  // keep the screen alive
                }
                stream.Call("close");
            }
            done(uri);
        }

        private static void Share(AndroidJavaObject activity, List<AndroidJavaObject> uris)
        {
            using var intent = new AndroidJavaObject("android.content.Intent", uris.Count == 1 ? "android.intent.action.SEND" : "android.intent.action.SEND_MULTIPLE");
            intent.Call<AndroidJavaObject>("setType", "application/octet-stream");
            if (uris.Count == 1) intent.Call<AndroidJavaObject>("putExtra", "android.intent.extra.STREAM", uris[0]);
            else
            {
                using var list = new AndroidJavaObject("java.util.ArrayList");
                foreach (var u in uris) list.Call<bool>("add", u);
                intent.Call<AndroidJavaObject>("putParcelableArrayListExtra", "android.intent.extra.STREAM", list);
            }
            intent.Call<AndroidJavaObject>("addFlags", 1);  // FLAG_GRANT_READ_URI_PERMISSION
            using var intentClass = new AndroidJavaClass("android.content.Intent");
            using var chooser = intentClass.CallStatic<AndroidJavaObject>("createChooser", intent, "Отправить запись AR Map");
            activity.Call("startActivity", chooser);
        }
#endif
    }
}
