import os
import requests
import stripe

stripe.api_key = os.environ["STRIPE_API_KEY"]

def get_models():
    return requests.get("https://api.openai.com/v1/models")

def get_partner():
    return requests.get(os.environ["PARTNER_API_URL"] + "/items")
