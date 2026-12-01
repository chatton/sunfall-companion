package org.sunfall.companion;

import android.app.AlertDialog;
import android.app.PendingIntent;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageInstaller;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.text.InputType;
import android.widget.EditText;
import android.widget.FrameLayout;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Locale;

final class AppUpdater {
    private static final String RELEASES = "https://api.github.com/repos/chatton/sunfall-companion/releases";
    private static final String VERSION = "(0|[1-9][0-9]{0,2})";
    private static final long MAX_APK = 128L * 1024 * 1024;
    private final MainActivity activity;

    AppUpdater(MainActivity activity) {
        this.activity = activity;
    }

    void check() {
        EditText token = new EditText(activity);
        token.setSingleLine(true);
        token.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD);
        token.setHint("GitHub access token");
        token.setSaveEnabled(false);
        FrameLayout input = new FrameLayout(activity);
        int inset = (int) (24 * activity.getResources().getDisplayMetrics().density);
        input.setPadding(inset, 0, inset, 0);
        input.addView(token);
        new AlertDialog.Builder(activity)
            .setTitle("Check for updates")
            .setMessage("Enter a fine-grained GitHub token with Contents read access to chatton/sunfall-companion. The app uses it for this check and download.")
            .setView(input)
            .setNegativeButton("Cancel", null)
            .setPositiveButton("Check", (dialog, button) -> {
                String value = token.getText().toString().trim();
                token.getText().clear();
                if (value.matches("[A-Za-z0-9_]+")) findUpdate(value);
                else show("App updates", "Enter a valid GitHub access token.");
            }).show();
    }

    private void findUpdate(String token) {
        run("Checking GitHub…", () -> {
            PackageInfo installed = installedPackage();
            JSONObject release = latestRelease(token);
            String tag = release.getString("tag_name");
            if (!tag.startsWith("v") || versionNumber(tag.substring(1)) < 0) {
                throw new IOException("GitHub returned an unsupported release tag.");
            }
            if (versionNumber(tag.substring(1)) <= versionNumber(installed.versionName)) {
                return () -> show("App updates", "You have the latest version (" + installed.versionName + ").");
            }
            String filename = "sunfall-companion-" + tag + ".apk";
            JSONArray assets = release.getJSONArray("assets");
            for (int i = 0; i < assets.length(); i++) {
                JSONObject entry = assets.getJSONObject(i);
                if (!filename.equals(entry.getString("name"))) continue;
                long id = entry.getLong("id");
                long size = entry.getLong("size");
                String digest = entry.isNull("digest") ? "" : entry.getString("digest");
                if (id <= 0 || size <= 0 || size > MAX_APK ||
                    (!digest.isEmpty() && !digest.matches("sha256:[0-9a-f]{64}"))) {
                    throw new IOException("GitHub returned invalid APK information.");
                }
                return () -> offerUpdate(token, tag, id, size, digest);
            }
            throw new IOException("The latest release has no Sunfall APK attached.");
        });
    }

    static int versionNumber(String version) {
        if (version == null || !version.matches(VERSION + "\\." + VERSION + "\\." + VERSION)) return -1;
        String[] parts = version.split("\\.");
        return Integer.parseInt(parts[0]) * 1_000_000 + Integer.parseInt(parts[1]) * 1_000 + Integer.parseInt(parts[2]);
    }

    private JSONObject latestRelease(String token) throws Exception {
        HttpURLConnection request = connect(new URL(RELEASES + "/latest"), token, "application/vnd.github+json");
        try {
            int status = request.getResponseCode();
            if (status == 401 || status == 403 || status == 404) {
                throw new IOException("GitHub denied access or has no published release. Check the repository and token permissions.");
            }
            if (status != 200) throw new IOException("GitHub could not check for updates (HTTP " + status + ").");
            try (InputStream data = request.getInputStream(); ByteArrayOutputStream json = new ByteArrayOutputStream()) {
                copy(data, json, 1024 * 1024, null);
                return new JSONObject(new String(json.toByteArray(), StandardCharsets.UTF_8));
            }
        } finally {
            request.disconnect();
        }
    }

    private void offerUpdate(String token, String tag, long id, long size, String digest) {
        new AlertDialog.Builder(activity)
            .setTitle("Sunfall " + tag + " is available")
            .setMessage("Android will ask you to confirm installation. Your saves stay on this device.")
            .setNegativeButton("Cancel", null)
            .setPositiveButton("Download and install", (dialog, button) -> {
                if (!activity.getPackageManager().canRequestPackageInstalls()) {
                    new AlertDialog.Builder(activity)
                        .setTitle("Allow Sunfall to install updates")
                        .setMessage("Enable Allow from this source in Android Settings, then check for updates again.")
                        .setNegativeButton("Cancel", null)
                        .setPositiveButton("Open settings", (settings, which) -> activity.startActivity(
                            new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.fromParts("package", activity.getPackageName(), null))))
                        .show();
                    return;
                }
                run("Downloading and verifying Sunfall…", () -> {
                    File apk = File.createTempFile("update-", ".apk", activity.getCacheDir());
                    try {
                        download(token, id, size, digest, apk);
                        verify(apk, tag.substring(1));
                        install(apk, size);
                    } finally {
                        apk.delete();
                    }
                    return () -> {};
                });
            }).show();
    }

    private void download(String token, long id, long expectedSize, String expectedDigest, File apk) throws Exception {
        URL url = new URL(RELEASES + "/assets/" + id);
        for (int hop = 0; hop < 5; hop++) {
            HttpURLConnection request = connect(url, hop == 0 ? token : null, "application/octet-stream");
            try {
                int status = request.getResponseCode();
                if (status == 301 || status == 302 || status == 303 || status == 307 || status == 308) {
                    String location = request.getHeaderField("Location");
                    if (location == null) throw new IOException("GitHub did not provide a download URL.");
                    url = new URL(url, location);
                    String host = url.getHost().toLowerCase(Locale.ROOT);
                    if (!"https".equals(url.getProtocol()) || url.getUserInfo() != null ||
                        (url.getPort() != -1 && url.getPort() != 443) ||
                        !(host.equals("github.com") || host.endsWith(".githubusercontent.com"))) {
                        throw new IOException("GitHub returned an unexpected download host.");
                    }
                    continue;
                }
                if (status != 200) throw new IOException("GitHub could not download the APK (HTTP " + status + ").");
                MessageDigest digest = MessageDigest.getInstance("SHA-256");
                try (InputStream data = request.getInputStream(); OutputStream file = new FileOutputStream(apk)) {
                    if (copy(data, file, expectedSize, digest) != expectedSize) {
                        throw new IOException("The APK download was incomplete.");
                    }
                }
                if (!expectedDigest.isEmpty()) {
                    StringBuilder actual = new StringBuilder("sha256:");
                    for (byte value : digest.digest()) actual.append(String.format(Locale.ROOT, "%02x", value & 0xff));
                    if (!expectedDigest.contentEquals(actual)) throw new IOException("The download failed its SHA-256 check.");
                }
                return;
            } finally {
                request.disconnect();
            }
        }
        throw new IOException("GitHub redirected the download too many times.");
    }

    private HttpURLConnection connect(URL url, String token, String accept) throws IOException {
        HttpURLConnection request = (HttpURLConnection) url.openConnection();
        request.setInstanceFollowRedirects(false);
        request.setConnectTimeout(15_000);
        request.setReadTimeout(30_000);
        request.setRequestProperty("Accept", accept);
        if (token != null) request.setRequestProperty("Authorization", "Bearer " + token);
        return request;
    }

    private static long copy(InputStream input, OutputStream output, long limit, MessageDigest digest) throws IOException {
        long total = 0;
        byte[] buffer = new byte[32 * 1024];
        int count;
        while ((count = input.read(buffer)) != -1) {
            total += count;
            if (total > limit) throw new IOException("The response exceeds its expected size.");
            output.write(buffer, 0, count);
            if (digest != null) digest.update(buffer, 0, count);
        }
        return total;
    }

    @SuppressWarnings("deprecation")
    private int signingFlags() {
        return Build.VERSION.SDK_INT >= 28 ? PackageManager.GET_SIGNING_CERTIFICATES : PackageManager.GET_SIGNATURES;
    }

    private PackageInfo installedPackage() throws PackageManager.NameNotFoundException {
        return activity.getPackageManager().getPackageInfo(activity.getPackageName(), signingFlags());
    }

    @SuppressWarnings("deprecation")
    private static long versionCode(PackageInfo info) {
        return Build.VERSION.SDK_INT >= 28 ? info.getLongVersionCode() : info.versionCode;
    }

    @SuppressWarnings("deprecation")
    private static Signature[] signers(PackageInfo info) {
        if (Build.VERSION.SDK_INT < 28) return info.signatures;
        return info.signingInfo == null ? null : info.signingInfo.getApkContentsSigners();
    }

    private void verify(File apk, String version) throws Exception {
        PackageInfo installed = installedPackage();
        PackageInfo archive = activity.getPackageManager().getPackageArchiveInfo(apk.getPath(), signingFlags());
        if (archive == null || !installed.packageName.equals(archive.packageName) ||
            !version.equals(archive.versionName) || versionCode(archive) <= versionCode(installed)) {
            throw new IOException("The downloaded APK is not a newer Sunfall package.");
        }
        Signature[] oldSigners = signers(installed);
        Signature[] newSigners = signers(archive);
        if (oldSigners == null || oldSigners.length == 0 || newSigners == null ||
            !new HashSet<>(Arrays.asList(oldSigners)).equals(new HashSet<>(Arrays.asList(newSigners)))) {
            throw new IOException("This APK was signed with a different key from your installed copy.");
        }
    }

    private void install(File apk, long size) throws IOException {
        PackageInstaller installer = activity.getPackageManager().getPackageInstaller();
        PackageInstaller.SessionParams params = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
        params.setAppPackageName(activity.getPackageName());
        params.setSize(size);
        if (Build.VERSION.SDK_INT >= 31) params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_REQUIRED);
        int sessionId = installer.createSession(params);
        boolean committed = false;
        try (PackageInstaller.Session session = installer.openSession(sessionId)) {
            try (InputStream input = new FileInputStream(apk); OutputStream output = session.openWrite("base.apk", 0, size)) {
                copy(input, output, size, null);
                session.fsync(output);
            }
            PendingIntent callback = PendingIntent.getBroadcast(activity, sessionId,
                new Intent(activity, UpdateInstallReceiver.class), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_MUTABLE);
            session.commit(callback.getIntentSender());
            committed = true;
        } finally {
            if (!committed) installer.abandonSession(sessionId);
        }
    }

    private interface Work {
        Runnable execute() throws Exception;
    }

    private void run(String message, Work work) {
        AlertDialog loading = new AlertDialog.Builder(activity).setMessage(message).setCancelable(false).show();
        new Thread(() -> {
            Runnable result;
            try {
                result = work.execute();
            } catch (Exception error) {
                String details = error instanceof IOException && error.getClass() == IOException.class
                    ? error.getMessage() : "Could not complete the update. Check your connection and Android install settings.";
                result = () -> show("App updates", details);
            }
            Runnable completion = result;
            activity.runOnUiThread(() -> {
                if (activity.isFinishing() || activity.isDestroyed()) return;
                loading.dismiss();
                completion.run();
            });
        }, "sunfall-update").start();
    }

    private void show(String title, String message) {
        new AlertDialog.Builder(activity).setTitle(title).setMessage(message).setPositiveButton("OK", null).show();
    }
}
