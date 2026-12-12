package app.rupsan.yatra;

import android.Manifest;
import android.app.Activity;
import android.content.ClipData;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Bundle;
import android.provider.MediaStore;
import android.webkit.ValueCallback;
import android.webkit.WebView;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.core.content.ContextCompat;
import androidx.core.content.FileProvider;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebChromeClient;
import java.io.File;
import java.util.ArrayList;
import java.util.List;

// The RupSan app: the live website in a web view (see capacitor.config.json).
// Upload buttons on the site open a picker with the camera as well as files and photos, as Chrome does,
// so people can photograph a receipt or an Aadhaar card straight away.
public class MainActivity extends BridgeActivity {

    private ValueCallback<Uri[]> pendingUpload;
    private android.webkit.WebChromeClient.FileChooserParams pendingParams;
    private Uri photoUri;

    private final ActivityResultLauncher<Intent> pickerLauncher =
        registerForActivityResult(new ActivityResultContracts.StartActivityForResult(), result -> finishUpload(result.getResultCode(), result.getData()));

    private final ActivityResultLauncher<String> cameraPermission =
        registerForActivityResult(new ActivityResultContracts.RequestPermission(), granted -> openPicker(granted));

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        bridge.getWebView().setWebChromeClient(new BridgeWebChromeClient(bridge) {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                // Not a photo upload, or the site asked for the camera only: Capacitor's own handling
                if (!acceptsImages(params) || params.isCaptureEnabled()) return super.onShowFileChooser(view, callback, params);
                if (pendingUpload != null) pendingUpload.onReceiveValue(null);
                pendingUpload = callback;
                pendingParams = params;
                if (ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
                    openPicker(true);
                } else {
                    cameraPermission.launch(Manifest.permission.CAMERA);
                }
                return true;
            }
        });
    }

    private static boolean acceptsImages(android.webkit.WebChromeClient.FileChooserParams params) {
        String[] types = params.getAcceptTypes();
        if (types == null || types.length == 0) return true;
        for (String t : types) {
            if (t == null || t.trim().isEmpty() || t.startsWith("image/") || t.equals("*/*")) return true;
        }
        return false;
    }

    // Files and photos, plus the camera when it's allowed
    private void openPicker(boolean withCamera) {
        if (pendingUpload == null) return;
        Intent pick = new Intent(Intent.ACTION_GET_CONTENT);
        pick.addCategory(Intent.CATEGORY_OPENABLE);
        List<String> types = new ArrayList<>();
        for (String t : pendingParams.getAcceptTypes()) {
            if (t != null && t.contains("/")) types.add(t.trim());
        }
        pick.setType(types.size() == 1 ? types.get(0) : "*/*");
        if (types.size() > 1) pick.putExtra(Intent.EXTRA_MIME_TYPES, types.toArray(new String[0]));
        if (pendingParams.getMode() == android.webkit.WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE) {
            pick.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        }
        Intent chooser = Intent.createChooser(pick, "Upload from");
        photoUri = null;
        if (withCamera) {
            try {
                File dir = new File(getCacheDir(), "camera");
                if (!dir.exists()) dir.mkdirs();
                File photo = File.createTempFile("photo-", ".jpg", dir);
                photoUri = FileProvider.getUriForFile(this, getPackageName() + ".fileprovider", photo);
                Intent camera = new Intent(MediaStore.ACTION_IMAGE_CAPTURE);
                camera.putExtra(MediaStore.EXTRA_OUTPUT, photoUri);
                camera.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_READ_URI_PERMISSION);
                camera.setClipData(ClipData.newRawUri("", photoUri));
                chooser.putExtra(Intent.EXTRA_INITIAL_INTENTS, new Intent[] { camera });
            } catch (Exception e) {
                photoUri = null;
            }
        }
        try {
            pickerLauncher.launch(chooser);
        } catch (Exception e) {
            finishUpload(Activity.RESULT_CANCELED, null);
        }
    }

    private void finishUpload(int resultCode, Intent data) {
        if (pendingUpload == null) return;
        Uri[] result = null;
        if (resultCode == Activity.RESULT_OK) {
            if (data != null && data.getClipData() != null && data.getClipData().getItemCount() > 0 && data.getData() == null && !isPhoto(data)) {
                ClipData clip = data.getClipData();
                result = new Uri[clip.getItemCount()];
                for (int i = 0; i < clip.getItemCount(); i++) result[i] = clip.getItemAt(i).getUri();
            } else if (data != null && data.getData() != null) {
                result = new Uri[] { data.getData() };
            } else if (photoUri != null && photoTaken()) {
                result = new Uri[] { photoUri };
            }
        }
        pendingUpload.onReceiveValue(result);
        pendingUpload = null;
        pendingParams = null;
    }

    // The camera answers with no data (or only our own photo address)
    private boolean isPhoto(Intent data) {
        ClipData clip = data.getClipData();
        return photoUri != null && clip != null && clip.getItemCount() == 1 && photoUri.equals(clip.getItemAt(0).getUri());
    }

    private boolean photoTaken() {
        try (android.os.ParcelFileDescriptor fd = getContentResolver().openFileDescriptor(photoUri, "r")) {
            return fd != null && fd.getStatSize() > 0;
        } catch (Exception e) {
            return false;
        }
    }
}
