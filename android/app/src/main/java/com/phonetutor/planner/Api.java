package com.phonetutor.planner;

import org.json.JSONObject;
import android.net.Uri;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import javax.net.ssl.HttpsURLConnection;

final class Api {
    static JSONObject request(JSONObject input, KeyVault vault) throws Exception {
        String service = input.getString("service");
        String path = input.getString("path");
        String method = input.getString("method");
        boolean ai = service.equals("ai");
        Uri uri = Uri.parse(path);
        String target;
        if (ai && path.equals("/v1/messages") && method.equals("POST")) {
            target = "https://api.anthropic.com";
        } else if (service.equals("classroom") && method.equals("GET") &&
                   uri.getPath() != null && uri.getPath().matches("/v1/courses(?:/[a-zA-Z0-9_-]+/(announcements|courseWork))?") &&
                   !uri.isAbsolute() && uri.getAuthority() == null && uri.getFragment() == null) {
            target = "https://classroom.googleapis.com";
        } else {
            throw new IllegalArgumentException("Unsupported provider request.");
        }
        String credential = vault.get(ai ? "aiKey" : "classroomToken");
        if (credential.isEmpty()) throw new IllegalStateException(ai ? "Add your Anthropic API key first." : "Connect Google Classroom first.");
        HttpsURLConnection call = (HttpsURLConnection) new URL(target + path).openConnection();
        try {
            call.setRequestMethod(method);
            call.setConnectTimeout(15000);
            call.setReadTimeout(ai ? 100000 : 30000);
            call.setInstanceFollowRedirects(false);
            call.setUseCaches(false);
            call.setRequestProperty("Accept", "application/json");
            if (ai) {
                call.setRequestProperty("x-api-key", credential);
                call.setRequestProperty("anthropic-version", "2023-06-01");
                call.setRequestProperty("Content-Type", "application/json");
                byte[] data = input.getJSONObject("body").toString().getBytes(StandardCharsets.UTF_8);
                call.setDoOutput(true);
                call.setFixedLengthStreamingMode(data.length);
                try (OutputStream out = call.getOutputStream()) { out.write(data); }
            } else {
                call.setRequestProperty("Authorization", "Bearer " + credential);
            }
            int status = call.getResponseCode();
            if (status < 200 || status >= 300) {
                if (status == 401 || status == 403) throw new IllegalStateException(ai ?
                    "Anthropic denied access. Check your API key, model and billing." :
                    "Google denied access. Reconnect Classroom and grant read access.");
                if (status == 429) throw new IllegalStateException("The provider's rate limit was reached. Try again later.");
                throw new IllegalStateException((ai ? "Anthropic" : "Google Classroom") + " returned HTTP " + status + ".");
            }
            try (InputStream stream = call.getInputStream()) {
                return new JSONObject(new String(read(stream, 8 * 1024 * 1024), StandardCharsets.UTF_8));
            }
        } finally { call.disconnect(); }
    }

    static void reportContent(JSONObject input) throws Exception {
        if (BuildConfig.REPORT_URL.isEmpty()) throw new IllegalStateException(
            "Reporting is unavailable in this build. The publisher must configure the report endpoint.");
        String kind = input.getString("kind").trim();
        String text = input.getString("text").trim();
        String reason = input.getString("reason").trim();
        if (kind.isEmpty() || kind.length() > 80 || text.isEmpty() || text.length() > 16000 ||
            reason.isEmpty() || reason.length() > 1200) throw new IllegalArgumentException("Enter a shorter report with a reason.");
        byte[] body = new JSONObject().put("kind", kind).put("text", text).put("reason", reason)
            .toString().getBytes(StandardCharsets.UTF_8);
        HttpsURLConnection call = (HttpsURLConnection) new URL(BuildConfig.REPORT_URL).openConnection();
        try {
            call.setConnectTimeout(10000);
            call.setReadTimeout(15000);
            call.setInstanceFollowRedirects(false);
            call.setUseCaches(false);
            call.setRequestMethod("POST");
            call.setRequestProperty("Content-Type", "application/json");
            call.setDoOutput(true);
            call.setFixedLengthStreamingMode(body.length);
            try (OutputStream out = call.getOutputStream()) { out.write(body); }
            int status = call.getResponseCode();
            if (status < 200 || status >= 300) throw new IllegalStateException("The report could not be submitted. Please try again.");
        } finally { call.disconnect(); }
    }

    static void revokeGoogleToken(String token) throws Exception {
        HttpsURLConnection call = (HttpsURLConnection) new URL("https://oauth2.googleapis.com/revoke").openConnection();
        try {
            call.setConnectTimeout(10000);
            call.setReadTimeout(10000);
            call.setInstanceFollowRedirects(false);
            call.setRequestMethod("POST");
            call.setRequestProperty("Content-Type", "application/x-www-form-urlencoded");
            byte[] body = ("token=" + java.net.URLEncoder.encode(token, "UTF-8")).getBytes(StandardCharsets.UTF_8);
            call.setDoOutput(true);
            call.setFixedLengthStreamingMode(body.length);
            try (OutputStream out = call.getOutputStream()) { out.write(body); }
            if (call.getResponseCode() != 200) throw new IllegalStateException("Google could not revoke access.");
        } finally { call.disconnect(); }
    }

    static byte[] read(InputStream input, int limit) throws Exception {
        if (input == null) throw new IllegalArgumentException("The selected file could not be opened.");
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        byte[] buffer = new byte[16384];
        int count;
        while ((count = input.read(buffer)) != -1) {
            if (count > limit - bytes.size()) throw new IllegalArgumentException("This file or response exceeds the size limit.");
            bytes.write(buffer, 0, count);
        }
        return bytes.toByteArray();
    }
}
