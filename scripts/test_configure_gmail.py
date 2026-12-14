"""Security checks for the operator-only credential transfer, with synthetic data."""

import importlib.util
import io
import json
from pathlib import Path
import subprocess
import smtplib
import tempfile
import unittest
from contextlib import redirect_stdout
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("configure_gmail", Path(__file__).with_name("configure-gmail.py"))
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class ConfigureGmailTests(unittest.TestCase):
    def execute_remote(self, directory, smtp_error=None):
        target = Path(directory) / "gmail_app_password"
        program = module.REMOTE_PROGRAM.replace("/opt/unsaid/secrets/gmail_app_password", str(target))
        def metadata_response(request, timeout):
            del timeout
            return io.BytesIO(b"test-metadata-token" if request.full_url.endswith("/token") else b"i-0d3fd959ec7d5adea")
        output, errors = io.StringIO(), io.StringIO()
        with patch("sys.argv", ["remote"]), patch("sys.stdin", io.StringIO("abcdefghijklmnop\n")), \
             patch("sys.stdout", output), patch("sys.stderr", errors), patch("os.geteuid", return_value=0), \
             patch("os.fchown"), patch("urllib.request.build_opener") as opener, \
             patch("smtplib.SMTP_SSL") as smtp:
            opener.return_value.open.side_effect = metadata_response
            smtp.return_value.__enter__.return_value.login.side_effect = smtp_error
            try:
                exec(compile(program, "remote_gmail", "exec"), {})
            except SystemExit as error:
                return error.code, output.getvalue(), errors.getvalue()
        return 0, output.getvalue(), errors.getvalue()

    def test_failed_authentication_preserves_existing_secret_and_never_echoes_reply(self):
        with tempfile.TemporaryDirectory() as directory:
            target = Path(directory) / "gmail_app_password"
            target.write_text("previous-credential")
            status, stdout, stderr = self.execute_remote(directory, smtplib.SMTPAuthenticationError(535, b"private diagnostic"))
            self.assertEqual(status, 1)
            self.assertEqual(target.read_text(), "previous-credential")
            self.assertNotIn("private diagnostic", stdout + stderr)
            self.assertNotIn("abcdefghijklmnop", stdout + stderr)

    def test_success_installs_protected_file_without_leaving_temporary_copy(self):
        with tempfile.TemporaryDirectory() as directory:
            status, stdout, stderr = self.execute_remote(directory)
            target = Path(directory) / "gmail_app_password"
            self.assertEqual(status, 0)
            self.assertEqual(target.stat().st_mode & 0o777, 0o440)
            self.assertEqual(target.read_text(), "abcdefghijklmnop\n")
            self.assertEqual(list(Path(directory).iterdir()), [target])
            self.assertNotIn("abcdefghijklmnop", stdout + stderr)

    def test_accepts_google_display_spaces_but_not_control_or_shell_characters(self):
        self.assertEqual(module.normalized_password("abcd efgh ijkl mnop"), "abcdefghijklmnop")
        for value in ("", "abcd\nefghijklmnop", "abcd\tefghijklmnop", "abcdefghijklmnop;", "short"):
            with self.assertRaises(ValueError):
                module.normalized_password(value)

    def test_secret_is_only_in_stdin_and_never_in_argv_env_or_output(self):
        synthetic = "abcdefghijklmnop"
        result = subprocess.CompletedProcess([], 0, "Gmail : authentification SMTP vérifiée\n" + synthetic, "")
        output = io.StringIO()
        with patch.object(module.subprocess, "run", return_value=result) as runner, redirect_stdout(output):
            module.run_remote(["ssh", "test-host"], password=synthetic)
        args, kwargs = runner.call_args
        self.assertNotIn(synthetic, repr(args))
        self.assertNotIn("env", kwargs)
        self.assertEqual(kwargs["input"], synthetic + "\n")
        self.assertNotIn(synthetic, output.getvalue())

    def test_ssh_failures_do_not_echo_external_errors(self):
        result = subprocess.CompletedProcess([], 255, "", "sensitive external diagnostic")
        with patch.object(module.subprocess, "run", return_value=result):
            with self.assertRaisesRegex(ValueError, "Configuration SSH/SMTP échouée"):
                module.run_remote(["ssh", "test-host"], password="abcdefghijklmnop")

    def test_remote_program_compiles_and_uses_known_host_and_fixed_smtp(self):
        compile(module.REMOTE_PROGRAM, "remote_gmail", "exec")
        for transport, host in (("direct", "ubuntu@13.62.247.76"), ("ssm", "ubuntu@i-0d3fd959ec7d5adea")):
            config = {"transport": transport, "options": ["-o", "StrictHostKeyChecking=yes"], "host": host}
            result = subprocess.CompletedProcess([], 0, json.dumps(config), "")
            with patch.object(module.subprocess, "run", return_value=result) as runner:
                args = module.ssh_arguments()
            self.assertIn("StrictHostKeyChecking=yes", args)
            self.assertEqual(args[-1], host)
            self.assertEqual(runner.call_args.args[0][-1], "--print-config")
            self.assertEqual(runner.call_args.kwargs["stdin"], subprocess.DEVNULL)

    def test_transport_config_failures_never_echo_external_diagnostics(self):
        for result in (subprocess.CompletedProcess([], 1, "", "private diagnostic"),
                       subprocess.CompletedProcess([], 0, '{"unexpected":"private diagnostic"}', "")):
            with patch.object(module.subprocess, "run", return_value=result):
                with self.assertRaisesRegex(ValueError, "Configuration SSH indisponible"):
                    module.ssh_arguments()


if __name__ == "__main__":
    unittest.main()
