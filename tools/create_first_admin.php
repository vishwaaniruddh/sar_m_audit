<?php
declare(strict_types=1);

if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit("Not found.\n");
}

$configPath = dirname(__DIR__) . '/api/config.php';
if (!is_file($configPath)) {
    fwrite(STDERR, "Copy api/config.example.php to api/config.php and configure MySQL first.\n");
    exit(1);
}
$config = require $configPath;
$db = $config['db'];
$dsn = sprintf('mysql:host=%s;port=%s;dbname=%s;charset=%s', $db['host'], $db['port'], $db['database'], $db['charset']);

function ask(string $label): string {
    fwrite(STDOUT, $label);
    return trim((string)fgets(STDIN));
}
function hiddenPassword(): string {
    if (PHP_OS_FAMILY === 'Windows') {
        $script = '$s=Read-Host "Initial admin password" -AsSecureString; $p=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($s); try { [Console]::WriteLine([Runtime.InteropServices.Marshal]::PtrToStringBSTR($p)) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($p) }';
        $encoded = base64_encode(mb_convert_encoding($script, 'UTF-16LE', 'UTF-8'));
        $value = shell_exec('powershell.exe -NoProfile -EncodedCommand ' . escapeshellarg($encoded));
        if (is_string($value) && trim($value) !== '') return trim($value);
    } else {
        shell_exec('stty -echo');
        fwrite(STDOUT, 'Initial admin password: ');
        $value = trim((string)fgets(STDIN));
        shell_exec('stty echo');
        fwrite(STDOUT, "\n");
        return $value;
    }
    fwrite(STDERR, "Could not read a hidden password. Set it interactively in a secure local terminal and try again.\n");
    return '';
}

try {
    $pdo = new PDO($dsn, $db['username'], $db['password'], [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC]);
    $adminId = $pdo->query("SELECT id FROM users WHERE role_id=(SELECT id FROM roles WHERE name='admin') AND activity_status='active' LIMIT 1")->fetchColumn();
    if ($adminId) {
        fwrite(STDERR, "An active administrator already exists; no account was created.\n");
        exit(1);
    }
    $name = ask('Administrator name: ');
    $email = strtolower(ask('Administrator email: '));
    if ($name === '' || mb_strlen($name) > 160 || !filter_var($email, FILTER_VALIDATE_EMAIL)) {
        fwrite(STDERR, "Enter a name and a valid email address.\n");
        exit(1);
    }
    $password = hiddenPassword();
    if (strlen($password) < 8) {
        fwrite(STDERR, "Use a password with at least 8 characters. No account was created.\n");
        exit(1);
    }
    $roleId = $pdo->query("SELECT id FROM roles WHERE name='admin'")->fetchColumn();
    if (!$roleId) throw new RuntimeException('The roles table is missing the admin role. Import database/schema.sql first.');
    $stmt = $pdo->prepare('INSERT INTO users (role_id,full_name,email,password_hash) VALUES (?,?,?,?)');
    $stmt->execute([$roleId, $name, $email, password_hash($password, PASSWORD_DEFAULT)]);
    fwrite(STDOUT, "First administrator created. Keep these credentials private.\n");
} catch (Throwable $error) {
    fwrite(STDERR, 'Could not create administrator: ' . $error->getMessage() . "\n");
    exit(1);
}
