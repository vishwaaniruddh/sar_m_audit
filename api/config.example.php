<?php
declare(strict_types=1);

// Copy to config.php and fill in your local and production MySQL credentials.
$host = strtolower(preg_replace('/:\d+$/', '', trim((string)($_SERVER['HTTP_HOST'] ?? $_SERVER['SERVER_NAME'] ?? ''))));
$env = ($_ENV['APP_ENV'] ?? getenv('APP_ENV')) === 'production'
    ? 'production'
    : (($host === '' || in_array($host, ['localhost', '127.0.0.1', '::1'], true) || preg_match('/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/', $host) === 1)
        ? 'development'
        : 'production');

$localDb = [
    'host' => '127.0.0.1',
    'port' => 3306,
    'database' => 'sarmaudit',
    'username' => 'root',
    'password' => '',
    'charset' => 'utf8mb4',
];

$prodDb = [
    'host' => 'localhost',
    'remote_host' => '193.203.184.112',
    'port' => 3306,
    'database' => 'YOUR_PROD_DB',
    'username' => 'YOUR_PROD_USER',
    'password' => 'YOUR_PROD_PASSWORD',
    'charset' => 'utf8mb4',
];

return [
    'env' => $env,
    'db' => $env === 'production' ? $prodDb : $localDb,
    'local_db' => $localDb,
    'prod_db' => $prodDb,
    // For a separate development frontend, set this to its exact origin.
    'allowed_origin' => '',
    'session_name' => 'SARMAUDITSESSID',
];
