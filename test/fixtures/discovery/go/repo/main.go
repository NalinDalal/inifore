package main

import (
    "net/http"
    "os"
    stripe "github.com/stripe/stripe-go/v76"
)

func main() {
    stripe.Key = os.Getenv("STRIPE_SECRET_KEY")
    http.Get("https://api.github.com/repos/acme/app")
    http.Get(os.Getenv("PARTNER_URL"))
}
