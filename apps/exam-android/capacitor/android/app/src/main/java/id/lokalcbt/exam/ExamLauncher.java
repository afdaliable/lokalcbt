package id.lokalcbt.exam;

import android.content.Intent;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.journeyapps.barcodescanner.ScanContract;
import com.journeyapps.barcodescanner.ScanOptions;

@CapacitorPlugin(name = "ExamLauncher")
public class ExamLauncher extends Plugin {
    @PluginMethod
    public void open(PluginCall call) {
        try {
            String address = ServerAddress.parse(call.getString("address", "")).toString();
            Intent intent = new Intent(getContext(), ExamActivity.class).putExtra("address", address);
            getActivity().startActivity(intent);
            call.resolve(new JSObject().put("address", address));
        } catch (IllegalArgumentException error) {
            call.reject("Masukkan alamat server HTTP atau HTTPS yang valid.");
        }
    }

    @PluginMethod
    public void scan(PluginCall call) {
        ScanOptions options = new ScanOptions()
            .setDesiredBarcodeFormats(ScanOptions.QR_CODE)
            .setPrompt("Arahkan kamera ke kode QR alamat ujian")
            .setBeepEnabled(false);
        startActivityForResult(call, new ScanContract().createIntent(getContext(), options), "scanResult");
    }

    @ActivityCallback
    private void scanResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        String content = new ScanContract().parseResult(result.getResultCode(), result.getData()).getContents();
        if (content == null) {
            call.resolve();
            return;
        }
        try {
            call.resolve(new JSObject().put("address", ServerAddress.parse(content).toString()));
        } catch (IllegalArgumentException error) {
            call.reject("Kode QR tidak berisi alamat ujian yang valid.");
        }
    }
}
